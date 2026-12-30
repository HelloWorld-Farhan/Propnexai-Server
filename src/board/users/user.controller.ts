import { Body, Controller, Post, Get, Query, Headers, Req, Ip } from '@nestjs/common';
import type { Request } from 'express';
import { UserService } from './user.service';
import { SignUpDto } from './dto/signup.dto';
import { SignInDto } from './dto/signin.dto';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';

@ApiTags('Users')
@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Post('signup')
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, description: 'User successfully registered and token generated.' })
  @ApiResponse({ status: 400, description: 'Bad Request - Validation failed or passwords do not match.' })
  @ApiResponse({ status: 409, description: 'Conflict - Email already exists.' })
  async signUp(@Body() signUpDto: SignUpDto, @Req() req: Request, @Ip() ip: string) {
    const userAgent = req.headers['user-agent'] || 'Unknown Browser';
    const realIp = (req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || ip) as string;
    const finalIp = Array.isArray(realIp) ? realIp[0] : (realIp?.split(',')[0] || ip || 'Unknown IP');
    return this.userService.signUp(signUpDto, finalIp, userAgent);
  }

  @Post('signin')
  @ApiOperation({ summary: 'Log in an existing user' })
  @ApiResponse({ status: 201, description: 'User successfully authenticated and token generated.' })
  @ApiResponse({ status: 401, description: 'Unauthorized - Invalid credentials.' })
  async signIn(@Body() signInDto: SignInDto, @Req() req: Request, @Ip() ip: string) {
    const userAgent = req.headers['user-agent'] || 'Unknown Browser';
    // If running behind a proxy like Nginx or Cloudflare, extract the real IP
    const realIp = (req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || ip) as string;
    const finalIp = Array.isArray(realIp) ? realIp[0] : (realIp?.split(',')[0] || ip || 'Unknown IP');
    return this.userService.signIn(signInDto, finalIp, userAgent);
  }

  @Post('me')
  @ApiOperation({ summary: 'Get current user profile (Using POST to match typical simple integrations if necessary, but GET is preferred. Wait, I will use GET)' })
  @ApiResponse({ status: 200, description: 'User profile retrieved successfully.' })
  @ApiResponse({ status: 401, description: 'Unauthorized - Invalid token.' })
  async getMePost(@Headers('authorization') authHeader: string) {
    return this.userService.getMe(authHeader);
  }

  @Get('me')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User profile retrieved successfully.' })
  @ApiResponse({ status: 401, description: 'Unauthorized - Invalid token.' })
  async getMe(@Headers('authorization') authHeader: string) {
    return this.userService.getMe(authHeader);
  }

  @Get('dashboard-stats')
  @ApiOperation({ summary: 'Get current user dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Stats retrieved successfully.' })
  @ApiResponse({ status: 401, description: 'Unauthorized - Invalid token.' })
  async getDashboardStats(@Headers('authorization') authHeader: string) {
    return this.userService.getDashboardStats(authHeader);
  }

  @Get('billing-history')
  @ApiOperation({ summary: 'Get billing and transaction history' })
  async getBillingHistory(@Headers('authorization') authHeader: string) {
    return this.userService.getBillingHistory(authHeader);
  }

  @Post('topup')
  @ApiOperation({ summary: 'Simulate a credit topup' })
  async topupCredits(@Headers('authorization') authHeader: string, @Body('amount') amount: number) {
    return this.userService.topupCredits(authHeader, amount || 5000);
  }

  @Post('request-topup')
  @ApiOperation({ summary: 'Request a credit topup from the admin' })
  async requestTopup(@Headers('authorization') authHeader: string, @Body('amount') amount: number) {
    return this.userService.requestTopup(authHeader, amount);
  }

  @Get('calls/inbound')
  @ApiOperation({ summary: 'Get inbound call logs for the authenticated user company' })
  async getInboundCalls(
    @Headers('authorization') authHeader: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
  ) {
    return this.userService.getInboundCalls(authHeader, {
      page: page ? parseInt(page) : 1,
      limit: limit ? parseInt(limit) : 8,
      status,
    });
  }

  @Post('remind-admin')
  @ApiOperation({ summary: 'Send a reminder to the admin' })
  async remindAdmin(@Headers('authorization') authHeader: string) {
    return this.userService.remindAdmin(authHeader);
  }

  @Get('recent-activity')
  @ApiOperation({ summary: 'Get recent activity for the dashboard' })
  async getRecentActivity(@Headers('authorization') authHeader: string) {
    return this.userService.getRecentActivity(authHeader);
  }
}
