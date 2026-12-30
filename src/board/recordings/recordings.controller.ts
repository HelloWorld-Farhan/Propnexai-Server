import { Controller, Get, Param, Res, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

import { GridFSBucket } from 'mongodb';

@Controller('recordings')
export class RecordingsController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get(':call_id')
  async getRecording(@Param('call_id') callId: string, @Res() res: any) {
    const db = this.connection.db!;
    const bucket = new GridFSBucket(db, { bucketName: 'fs' });
    const filename = `${callId}.wav`;

    const files = await db.collection('fs.files').find({ filename }).toArray();
    if (!files || files.length === 0) {
      throw new NotFoundException('Recording not found');
    }

    res.set('Content-Type', 'audio/wav');
    const downloadStream = bucket.openDownloadStreamByName(filename);
    
    downloadStream.on('error', (err) => {
      console.error('Error streaming audio:', err);
      if (!res.headersSent) {
        res.status(500).send('Error streaming audio');
      }
    });

    downloadStream.pipe(res);
  }

  @Get('transcript/:call_id')
  async getTranscript(@Param('call_id') callId: string) {
    const db = this.connection.db!;
    
    // Check multiple collections just in case
    let call = await db.collection('CallLogs').findOne({ call_id: callId });
    if (!call) {
      call = await db.collection('Calls').findOne({ call_id: callId });
    }
    if (!call) {
      call = await db.collection('Webhooks').findOne({ call_id: callId });
    }

    if (!call) {
      throw new NotFoundException('Call transcript not found');
    }

    return {
      call_id: callId,
      transcript: call.transcript || null,
    };
  }
}
