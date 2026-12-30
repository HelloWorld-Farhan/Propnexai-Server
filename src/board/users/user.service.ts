import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { User } from './user.entity';
import { SignUpDto } from './dto/signup.dto';
import { SignInDto } from './dto/signin.dto';

function getAppsScriptWebhookUrl(): string | null {
  return (
    process.env.GOOGLE_SCRIPT_WEBHOOK_URL ||
    process.env.GOOGLE_APPS_SCRIPT_URL ||
    process.env.APPS_SCRIPT_WEBHOOK_URL ||
    null
  );
}

@Injectable()
export class UserService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    private readonly jwtService: JwtService,
  ) {}

  async signUp(signUpDto: SignUpDto, ip?: string, userAgent?: string) {
    const { firstName, lastName, email, phone, password, confirmPassword } = signUpDto;

    if (password !== confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const existingUser = await this.userModel.findOne({ email }).exec();
    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const newUser = new this.userModel({
      firstName,
      lastName,
      email,
      phone,
      passwordHash,
      clerkUserId: `local_${Date.now()}_${Math.random().toString(36).substring(7)}`,
    });

    const savedUser = await newUser.save();

    // Create the PendingApproval record so the Admin Panel sees the new user!
    try {
      await this.userModel.db.collection('PendingApproval').insertOne({
        email: savedUser.email,
        status: 'PENDING',
        createdAt: new Date(),
        updatedAt: new Date()
      });
    } catch (e) {
      console.error("Failed to create PendingApproval record:", e);
    }

    // Log USER_SIGNUP system event
    try {
      const { ObjectId } = require('mongodb');
      await this.userModel.db.collection('SystemEvent').insertOne({
        _id: new ObjectId(),
        type: 'USER_SIGNUP',
        title: 'New User Registration',
        message: `${savedUser.firstName} ${savedUser.lastName} signed up (${savedUser.email})`,
        companyId: null,
        actorId: savedUser._id,
        payload: {
          ip: ip || 'Unknown IP',
          browser: userAgent || 'Unknown Browser',
          email: savedUser.email
        },
        createdAt: new Date(),
      });
    } catch (logErr) {
      console.error('Failed to log USER_SIGNUP event', logErr);
    }

    const payload = { sub: savedUser._id, email: savedUser.email };
    const accessToken = await this.jwtService.signAsync(payload);

    // Send Webhook to Google Apps Script for New Registration
    try {
      const webhookUrl = getAppsScriptWebhookUrl();
      if (webhookUrl) {
        fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "new_registration",
            name: `${savedUser.firstName} ${savedUser.lastName}`.trim(),
            email: savedUser.email
          }),
        }).catch(err => console.error("Failed to trigger registration webhook background task:", err));
      }
    } catch (webhookErr) {
      console.error("Failed to send Google Apps Script registration webhook:", webhookErr);
    }

    return {
      accessToken,
      access_token: accessToken,
      user: {
        id: savedUser._id,
        firstName: savedUser.firstName,
        lastName: savedUser.lastName,
        email: savedUser.email,
        phone: savedUser.phone,
        companyId: null,
        contractId: null,
      },
    };
  }

  async remindAdmin(authHeader: string) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }
    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new UnauthorizedException('User not found');

    const pending = await this.userModel.db.collection('PendingApproval').findOne({ email: user.email });
    if (pending && pending.remindedAt) {
      const hoursSinceLastReminder = (new Date().getTime() - new Date(pending.remindedAt).getTime()) / (1000 * 60 * 60);
      if (hoursSinceLastReminder < 24) {
        throw new BadRequestException('You can only send a reminder once every 24 hours.');
      }
    }

    // Make sure it's in PendingApproval (only update, don't recreate if deleted)
    await this.userModel.db.collection('PendingApproval').updateOne(
      { email: user.email },
      { 
        $set: { 
          name: `${user.firstName} ${user.lastName}`, 
          email: user.email,
          userId: user._id.toString(),
          updatedAt: new Date(),
          remindedAt: new Date()
        } 
      },
      { upsert: false }
    );

    // Fire webhook to GAS
    try {
      const webhookUrl = getAppsScriptWebhookUrl();
      if (webhookUrl) {
        fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "reminder_approval",
            name: `${user.firstName} ${user.lastName}`.trim(),
            email: user.email
          })
        }).catch(err => console.error("Webhook trigger failed:", err));
      }
    } catch (err) {
      console.error("Webhook trigger failed:", err);
    }

    return { success: true };
  }

  async signIn(signInDto: SignInDto, ip?: string, userAgent?: string) {
    const { email, password } = signInDto;

    const user = await this.userModel.findOne({ email }).exec();
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const payload = { sub: user._id, email: user.email };
    const accessToken = await this.jwtService.signAsync(payload);

    let companyId: string | null = null;
    let contractId: string | null = null;
    let assignedNumber: string | null = null;
    let creditBalance = { creditsRemaining: 0, creditsUsed: 0 };
    let approvalStatus = 'APPROVED';

    let debug = "";
    try {
      debug += `user_id_type: ${typeof user._id}, user_id: ${user._id.toString()}. `;
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) {
        debug += `Found company! `;
        companyId = company._id.toString();
        contractId = company.contractId;
        assignedNumber = company.assignedNumber || null;
      } else {
        debug += `No company found for ownerUserId: ${user._id.toString()}. `;
        const member = await this.userModel.db.collection('CompanyMember').findOne({ userId: user._id });
        if (member) {
          debug += `Found member! `;
          companyId = member.companyId.toString();
          const memberCompany = await this.userModel.db.collection('Company').findOne({ _id: member.companyId });
          if (memberCompany) {
             contractId = memberCompany.contractId;
             assignedNumber = memberCompany.assignedNumber || null;
          }
        }
      }
      
      if (companyId) {
        try {
          const { ObjectId } = require('mongodb');
          const cb = await this.userModel.db.collection('CreditBalance').findOne({ companyId: new ObjectId(companyId) });
          if (cb) {
            // creditsRemaining is the net balance (already updated by call handler)
            creditBalance = {
              creditsRemaining: Math.max(0, cb.creditsRemaining || 0),
              creditsUsed: cb.creditsUsed || 0,
            };
          }
        } catch(e) {}
      }
      
      if (!companyId) {
        const pending = await this.userModel.db.collection('PendingApproval').findOne({ email: user.email });
        if (pending) {
          if (pending.status === 'REJECTED') {
            approvalStatus = 'REJECTED';
          } else {
            approvalStatus = 'PENDING';
          }
        } else {
          approvalStatus = 'PENDING';
        }
      }

      // Log USER_LOGIN system event
      try {
        const { ObjectId } = require('mongodb');
        await this.userModel.db.collection('SystemEvent').insertOne({
          _id: new ObjectId(),
          type: 'USER_LOGIN',
          title: 'User Login',
          message: `${user.firstName} ${user.lastName} logged into the system`,
          companyId: companyId ? new ObjectId(companyId) : null,
          actorId: user._id,
          payload: {
            ip: ip || 'Unknown IP',
            browser: userAgent || 'Unknown Browser',
            email: user.email
          },
          createdAt: new Date(),
        });
      } catch (logErr) {
        console.error('Failed to log USER_LOGIN event', logErr);
      }

    } catch (err) {
      debug += `Error: ${err.message}. `;
      console.error('Error fetching company for user', err);
    }

    return {
      accessToken,
      access_token: accessToken,
      debug,
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        companyId,
        contractId,
        assignedNumber,
        creditBalance,
        approvalStatus
      },
    };
  }

  async getMe(authHeader: string) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    let companyId: string | null = null;
    let contractId: string | null = null;
    let assignedNumber: string | null = null;
    let creditBalance = { creditsRemaining: 0, creditsUsed: 0 };
    let remindedAt: Date | null = null;
    let numberRemindedAt: Date | null = null;

    let approvalStatus = 'APPROVED';

    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) {
        companyId = company._id.toString();
        contractId = company.contractId;
        assignedNumber = company.assignedNumber || null;
        console.log(`[getMe] Found company by owner: ${companyId}, assignedNumber: ${assignedNumber}`);
      } else {
        const member = await this.userModel.db.collection('CompanyMember').findOne({ userId: user._id });
        if (member) {
          const comp = await this.userModel.db.collection('Company').findOne({ _id: member.companyId });
          if (comp) {
            companyId = comp._id.toString();
            contractId = comp.contractId;
            assignedNumber = comp.assignedNumber || null;
            console.log(`[getMe] Found company by member: ${companyId}, assignedNumber: ${assignedNumber}`);
          }
        }
      }

      if (companyId) {
        try {
          const { ObjectId } = require('mongodb');
          const cb = await this.userModel.db.collection('CreditBalance').findOne({ companyId: new ObjectId(companyId) });
          if (cb) {
            creditBalance = {
              creditsRemaining: cb.creditsRemaining || 0,
              creditsUsed: cb.creditsUsed || 0,
            };
          }
        } catch(e) {}
      } else {
        // User has no company, check PendingApproval
        const pending = await this.userModel.db.collection('PendingApproval').findOne({ email: user.email });
        if (pending) {
          if (pending.remindedAt) remindedAt = pending.remindedAt;
          if (pending.status === 'REJECTED') {
            approvalStatus = 'REJECTED';
          } else if (pending.status === 'APPROVED') {
            // Company was deleted!
            await this.userModel.db.collection('PendingApproval').updateOne(
              { email: user.email },
              { $set: { status: 'PENDING' } }
            );
            approvalStatus = 'PENDING';
            
            // Re-trigger webhook
            try {
              const webhookUrl = getAppsScriptWebhookUrl();
              if (webhookUrl) {
                await fetch(webhookUrl, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    type: "new_registration",
                    name: `${user.firstName} ${user.lastName}`.trim(),
                    email: user.email
                  }),
                }).catch(err => console.error("Failed to trigger webhook on deleted account:", err));
              }
            } catch (e) {}
          } else {
            approvalStatus = 'PENDING';
          }
        } else {
            approvalStatus = 'PENDING';
        }
      }

      if (assignedNumber === null && companyId) {
        try {
          const numberRequest = await this.userModel.db.collection('SupportRequest').findOne({ 
            email: user.email, 
            message: "Number Assignment Request" 
          });
          if (numberRequest && numberRequest.updatedAt) {
            numberRemindedAt = numberRequest.updatedAt;
          }
        } catch (e) {}
      }
    } catch (err) {
      console.error('Error fetching company for user', err);
    }

    return {
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        companyId,
        contractId,
        assignedNumber,
        creditBalance,
        approvalStatus,
        remindedAt,
        numberRemindedAt
      },
    };
  }

  async getDashboardStats(authHeader: string) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    let companyId: string | null = null;
    let assignedNumber: string | null = null;
    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) {
        companyId = company._id.toString();
        assignedNumber = company.assignedNumber || null;
      } else {
        const member = await this.userModel.db.collection('CompanyMember').findOne({ userId: user._id });
        if (member) {
          companyId = member.companyId.toString();
          const comp = await this.userModel.db.collection('Company').findOne({ _id: member.companyId });
          if (comp) {
            assignedNumber = comp.assignedNumber || null;
          }
        }
      }
    } catch (err) {}

    let inboundCalls = 0;
    let outboundCalls = 0;
    let activeAgents = 0;
    let creditsUsed = 0;

    let inboundTrend = 0;
    let outboundTrend = 0;
    let agentsTrend = 0;
    let creditsTrend = 0;

    if (companyId) {
      try {
        const { ObjectId } = require('mongodb');
        const cId = new ObjectId(companyId);

        const now = new Date();
        const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

        const startOfThisWeek = new Date(now);
        startOfThisWeek.setDate(now.getDate() - now.getDay());
        const startOfLastWeek = new Date(startOfThisWeek);
        startOfLastWeek.setDate(startOfThisWeek.getDate() - 7);

        // Try to fetch real counts
        try {
          const inboundFilter: any = { direction: 'INBOUND' };
          const outboundFilter: any = { direction: 'OUTBOUND' };
          if (assignedNumber) {
            inboundFilter.$or = [{ companyId: cId }, { "providerWebhook.callid": assignedNumber }];
            outboundFilter.$or = [{ companyId: cId }, { "providerWebhook.callid": assignedNumber }];
          } else {
            inboundFilter.companyId = cId;
            outboundFilter.companyId = cId;
          }

          inboundCalls = await this.userModel.db.collection('CallLog').countDocuments(inboundFilter);
          outboundCalls = await this.userModel.db.collection('CallLog').countDocuments(outboundFilter);

          const inThisM = await this.userModel.db.collection('CallLog').countDocuments({ ...inboundFilter, createdAt: { $gte: startOfThisMonth } });
          const inLastM = await this.userModel.db.collection('CallLog').countDocuments({ ...inboundFilter, createdAt: { $gte: startOfLastMonth, $lt: startOfThisMonth } });
          inboundTrend = inLastM === 0 ? (inThisM > 0 ? 100 : 0) : Number((((inThisM - inLastM) / inLastM) * 100).toFixed(1));

          const outThisM = await this.userModel.db.collection('CallLog').countDocuments({ ...outboundFilter, createdAt: { $gte: startOfThisMonth } });
          const outLastM = await this.userModel.db.collection('CallLog').countDocuments({ ...outboundFilter, createdAt: { $gte: startOfLastMonth, $lt: startOfThisMonth } });
          outboundTrend = outLastM === 0 ? (outThisM > 0 ? 100 : 0) : Number((((outThisM - outLastM) / outLastM) * 100).toFixed(1));
        } catch(e) {}

        try {
          activeAgents = await this.userModel.db.collection('AiAgent').countDocuments({ companyId: cId, status: 'ACTIVE' });
          const agentsThisW = await this.userModel.db.collection('AiAgent').countDocuments({ companyId: cId, status: 'ACTIVE', createdAt: { $gte: startOfThisWeek } });
          const agentsLastW = await this.userModel.db.collection('AiAgent').countDocuments({ companyId: cId, status: 'ACTIVE', createdAt: { $gte: startOfLastWeek, $lt: startOfThisWeek } });
          agentsTrend = agentsLastW === 0 ? (agentsThisW > 0 ? 100 : 0) : Number((((agentsThisW - agentsLastW) / agentsLastW) * 100).toFixed(1));
        } catch(e) {}

        try {
          const cb = await this.userModel.db.collection('CreditBalance').findOne({ companyId: cId });
          if (cb) {
            creditsUsed = cb.creditsUsed || 0;
            // Since we don't have historical monthly credits used snapshots, we will just return 0 for trend or simulate it.
            creditsTrend = creditsUsed > 0 ? 100 : 0;
          }
        } catch(e) {}
      } catch (err) {}
    }

    return {
      inboundCalls,
      inboundTrend,
      outboundCalls,
      outboundTrend,
      activeAgents,
      agentsTrend,
      creditsUsed,
      creditsTrend,
      recentActivity: []
    };
  }

  async getBillingHistory(authHeader: string) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new UnauthorizedException('User not found');

    let companyId: string | null = null;
    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) companyId = company._id.toString();
    } catch (err) {}

    let history: any[] = [];
    if (companyId) {
      try {
        const { ObjectId } = require('mongodb');
        const cId = new ObjectId(companyId);
        const docs = await this.userModel.db.collection('BillingHistory').find({ companyId: cId }).sort({ date: -1 }).toArray();
        history = docs.map(d => ({
          id: d._id.toString(),
          date: d.date,
          description: d.description,
          type: d.type,
          credits: d.credits,
          amount: d.amount,
          status: d.status
        }));
      } catch (e) {}
    }

    return history;
  }

  async topupCredits(authHeader: string, amount: number) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new UnauthorizedException('User not found');

    let companyId: string | null = null;
    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) companyId = company._id.toString();
    } catch (err) {}

    if (!companyId) throw new BadRequestException('Company not found for user');

    const { ObjectId } = require('mongodb');
    const cId = new ObjectId(companyId);

    // Update or create CreditBalance
    const existingCb = await this.userModel.db.collection('CreditBalance').findOne({ companyId: cId });
    if (existingCb) {
      await this.userModel.db.collection('CreditBalance').updateOne(
        { companyId: cId },
        { $inc: { creditsRemaining: amount } }
      );
    } else {
      await this.userModel.db.collection('CreditBalance').insertOne({
        companyId: cId,
        creditsRemaining: amount,
        creditsUsed: 0,
        createdAt: new Date(),
        updatedAt: new Date()
      });
    }

    // Insert BillingHistory record
    const pricePer1000 = 39.8; // e.g. SGD 199 for 5000 credits
    const cost = Math.round((amount / 1000) * pricePer1000);
    
    await this.userModel.db.collection('BillingHistory').insertOne({
      companyId: cId,
      date: new Date().toISOString(),
      description: `Credit Top-Up — ${amount.toLocaleString()} credits`,
      type: 'top-up',
      credits: amount,
      amount: cost,
      status: 'completed',
      createdAt: new Date()
    });

    return { success: true, amount };
  }

  async requestTopup(authHeader: string, amount: number) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new UnauthorizedException('User not found');

    let companyId: string | null = null;
    let companyName: string | null = null;
    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) {
        companyId = company._id.toString();
        companyName = company.name;
      }
    } catch (err) {}

    if (!companyId) throw new BadRequestException('Company not found for user');

    const { ObjectId } = require('mongodb');
    const cId = new ObjectId(companyId);

    const existingCb = await this.userModel.db.collection('CreditBalance').findOne({ companyId: cId });
    const currentBalance = existingCb ? (existingCb.creditsRemaining || 0) : 0;
    
    if (currentBalance + amount > 10000) {
      throw new BadRequestException(`Cannot exceed 10,000 maximum limit. You can request up to ${10000 - currentBalance} more credits.`);
    }

    // Trigger webhook to Google Apps Script
    try {
      const webhookUrl = getAppsScriptWebhookUrl();
      if (webhookUrl) {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'credit_request',
            amount: amount,
            name: user.firstName + ' ' + user.lastName,
            email: user.email,
            companyId: companyId,
            companyName: companyName
          })
        });
      }
    } catch (err) {
      console.error('Failed to trigger credit request webhook', err);
    }

    try {
      await this.userModel.db.collection('SupportRequest').insertOne({
        companyId: cId,
        email: user.email,
        name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Unknown User',
        reason: 'BILLING_CREDITS',
        message: `Credit Request: ${amount}`,
        status: 'NEW',
        createdAt: new Date(),
        updatedAt: new Date()
      });
    } catch (err) {
      console.error('Failed to save credit request to SupportRequest', err);
    }

    return { success: true, requestedAmount: amount };
  }

  async getRecentActivity(authHeader: string) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new UnauthorizedException('User not found');

    let companyId: string | null = null;
    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) companyId = company._id.toString();
    } catch (err) {}

    let activity: any[] = [];
    if (companyId) {
      const { ObjectId } = require('mongodb');
      const cId = new ObjectId(companyId);
      
      try {
        const now = new Date();
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        
        const calls = await this.userModel.db.collection('CallLog')
          .find({ 
            companyId: cId,
            direction: 'INBOUND',
            createdAt: { $gte: startOfDay }
          })
          .sort({ createdAt: -1 })
          .limit(10)
          .toArray();

        const allActivities = [
          ...calls.map(c => {
             const phone = c.customerNumber || (c.providerWebhook && c.providerWebhook.phone) || 'Unknown';
             const isComplete = c.status === 'COMPLETED' || c.status === 'completed';
             const duration = c.durationSeconds || 0;
             const isOutbound = c.direction === 'OUTBOUND';
             return {
               id: c._id.toString(),
               title: isOutbound ? 'Outbound Call' : 'Inbound Call',
               description: `${isComplete ? 'Completed' : 'Missed'} call ${isOutbound ? 'to' : 'from'} ${phone} (${duration}s)`,
               createdAt: c.startedAt || c.createdAt,
               type: isOutbound ? 'outbound' : 'inbound'
             };
          })
        ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
         .slice(0, 10);
          
        activity = allActivities.map(t => {
          // Format relative time (e.g., "2m ago")
          const diffMs = Date.now() - new Date(t.createdAt).getTime();
          const diffMins = Math.floor(diffMs / 60000);
          const diffHours = Math.floor(diffMins / 60);
          const diffDays = Math.floor(diffHours / 24);
          let timestamp = 'just now';
          if (diffDays > 0) timestamp = `${diffDays}d ago`;
          else if (diffHours > 0) timestamp = `${diffHours}h ago`;
          else if (diffMins > 0) timestamp = `${diffMins}m ago`;

          return {
            id: t.id,
            title: t.title,
            description: t.description,
            timestamp,
            type: t.type
          };
        });
      } catch (e) {
        console.error("Error fetching recent activity:", e);
      }
    }
    
    return activity;
  }

  async getInboundCalls(authHeader: string, params: { page: number; limit: number; status?: string }) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token');
    }
    const token = authHeader.split(' ')[1];
    let payload: any;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch (e) {
      throw new UnauthorizedException('Invalid token');
    }

    const userId = payload.sub;
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new UnauthorizedException('User not found');

    const { ObjectId } = require('mongodb');

    // Resolve companyId for this user
    let companyId: any = null;
    let assignedNumber: string = '';
    try {
      const company = await this.userModel.db.collection('Company').findOne({ ownerUserId: user._id.toString() });
      if (company) {
        companyId = company._id;
        assignedNumber = company.assignedNumber || '';
      } else {
        const member = await this.userModel.db.collection('CompanyMember').findOne({ userId: user._id });
        if (member) {
          const comp = await this.userModel.db.collection('Company').findOne({ _id: member.companyId });
          if (comp) {
            companyId = comp._id;
            assignedNumber = comp.assignedNumber || '';
          }
        }
      }
    } catch (e) {}

    if (!companyId) {
      return {
        data: [],
        meta: { total: 0, page: params.page, limit: params.limit, totalPages: 1 }
      };
    }

    // Build query - filter by companyId or assignedNumber
    const query: any = { direction: 'INBOUND' };
    if (assignedNumber) {
      query.$or = [{ companyId: companyId }, { "providerWebhook.callid": assignedNumber }];
    } else {
      query.companyId = companyId;
    }

    if (params.status && params.status !== 'all') {
      query.status = params.status.toUpperCase();
    }

    const total = await this.userModel.db.collection('CallLog').countDocuments(query);
    const skip = (params.page - 1) * params.limit;
    const calls = await this.userModel.db.collection('CallLog')
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(params.limit)
      .toArray();

    const data = calls.map((c: any) => ({
      id: c._id.toString(),
      publicId: c.publicId || c._id.toString(),
      callLogId: c._id.toString(),
      direction: c.direction || 'INBOUND',
      status: c.status || 'completed',
      provider: c.provider || 'vapi',
      companyId: companyId.toString(),
      phoneNumberId: c.phoneNumberId || null,
      aiAgentId: c.aiAgentId || null,
      campaignId: null,
      correlationId: null,
      providerCallId: c.providerCallId || c.callId || null,
      providerStatus: c.status || null,
      durationSeconds: c.durationSeconds || 0,
      recordingUrl: c.recordingUrl || null,
      transcriptUrl: c.transcriptUrl || null,
      disconnectReason: null,
      answeredAt: c.answeredAt || c.startedAt || null,
      endedAt: c.endedAt || null,
      startedAt: c.startedAt || c.createdAt || new Date().toISOString(),
      createdAt: c.createdAt || new Date().toISOString(),
      updatedAt: c.updatedAt || new Date().toISOString(),
      customerNumber: c.customerNumber || c.phoneNumber || (c.providerWebhook && c.providerWebhook.phone) || null,
      assignedNumber: c.assignedNumber || (c.providerWebhook && c.providerWebhook.callid) || assignedNumber,
      creditsUsed: c.creditsUsed || 0,
    }));

    return {
      data,
      meta: {
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.ceil(total / params.limit) || 1,
      }
    };
  }
}
