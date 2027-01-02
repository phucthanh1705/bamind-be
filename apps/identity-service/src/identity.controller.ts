import { Controller, UseGuards } from "@nestjs/common";
import { GrpcAuthGuard } from "../../../libs/shared/grpc-auth";
import { GrpcMethod } from "@nestjs/microservices";
import { IdentityService } from "./identity.service";

@Controller()
@UseGuards(GrpcAuthGuard)
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}
  @GrpcMethod("IdentityService", "SendInvitation") sendInvitation(data: {
    email: string;
  }) {
    return this.identity.sendInvitation(data);
  }
  @GrpcMethod("IdentityService", "Refresh") refresh(data: { token: string }) {
    return this.identity.refresh(data);
  }
  @GrpcMethod("IdentityService", "ValidateAccess") validateAccess(data: {
    accessToken: string;
  }) {
    return this.identity.validateAccess(data);
  }
  @GrpcMethod("IdentityService", "Logout") logout(data: {
    accessToken: string;
  }) {
    return this.identity.logout(data);
  }
  @GrpcMethod("IdentityService", "GoogleLogin") googleLogin(data: {
    token: string;
  }) {
    return this.identity.googleLogin(data);
  }
  @GrpcMethod("IdentityService", "VerifyEmail") verifyEmail(data: {
    token: string;
  }) {
    return this.identity.verifyEmail(data);
  }
  @GrpcMethod("IdentityService", "Login") login(data: {
    email: string;
    password: string;
  }) {
    return this.identity.login(data);
  }
  @GrpcMethod("IdentityService", "ResendVerification")
  resendVerification(data: { email: string }) {
    return this.identity.resendVerification(data);
  }
  @GrpcMethod("IdentityService", "ForgotPassword") forgotPassword(data: {
    email: string;
  }) {
    return this.identity.forgotPassword(data);
  }
  @GrpcMethod("IdentityService", "ResetPassword") resetPassword(data: {
    token: string;
    password: string;
  }) {
    return this.identity.resetPassword(data);
  }
}
