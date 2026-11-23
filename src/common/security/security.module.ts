import { Global, Module } from '@nestjs/common';
import { IpBlocklistService } from './ip-blocklist.service';
import { CaptchaService } from './captcha.service';
import { CaptchaGuard } from '../guards/captcha.guard';

@Global()
@Module({
  providers: [IpBlocklistService, CaptchaService, CaptchaGuard],
  exports: [IpBlocklistService, CaptchaService, CaptchaGuard],
})
export class SecurityModule {}
