import { IsEmail, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SignInDto {
  @ApiProperty({ description: 'The registered email address of the user', example: 'john.doe@example.com' })
  @IsEmail({}, { message: 'Invalid email address' })
  @IsNotEmpty()
  email: string;

  @ApiProperty({ description: 'The password of the user', example: 'Password123' })
  @IsString()
  @IsNotEmpty()
  password: string;
}
