import "reflect-metadata";
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Inject,
  Module,
  OnModuleInit,
  Post,
  Headers,
  Get,
  Put,
  Param,
  Res,
  ValidationPipe,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ClientGrpc, ClientsModule, Transport } from "@nestjs/microservices";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import {
  IsEmail,
  IsString,
  IsOptional,
  Length,
  Matches,
  MaxLength,
} from "class-validator";
import { firstValueFrom, Observable, timeout } from "rxjs";
import { status } from "@grpc/grpc-js";
import helmet from "helmet";
import { identityAddress, protoPath } from "../../../libs/shared/config";
import { join } from "node:path";
import {
  authenticatedClient,
  internalSecret,
} from "../../../libs/shared/grpc-auth";

class LoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(8, 128) password!: string;
}
class RegisterDto extends LoginDto {
  @IsString() @Length(1, 100) @Matches(/\S/) name!: string;
}
class VerifyDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
}
class EmailDto {
  @IsEmail() @MaxLength(254) email!: string;
}
class ResetPasswordDto extends VerifyDto {
  @IsString() @Length(8, 128) password!: string;
}
class CreateWorkspaceDto {
  @IsString() @Length(1, 100) @Matches(/\S/) name!: string;
  @IsString() @Length(1, 2000) @Matches(/\S/) goal!: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
}
type IdentityClient = {
  register(data: RegisterDto): Observable<unknown>;
  verifyEmail(data: VerifyDto): Observable<unknown>;
  login(data: LoginDto): Observable<SessionReply>;
  refresh(data: { token: string }): Observable<SessionReply>;
  resendVerification(data: EmailDto): Observable<unknown>;
  forgotPassword(data: EmailDto): Observable<unknown>;
  resetPassword(data: ResetPasswordDto): Observable<unknown>;
  validateAccess(data: {
    accessToken: string;
  }): Observable<{ userId: string; roles: string[] }>;
  logout(data: { accessToken: string }): Observable<unknown>;
};
type SessionReply = {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  refreshToken: string;
};
type CookieResponse = {
  cookie(name: string, value: string, options: object): void;
  clearCookie(name: string, options: object): void;
};
const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.COOKIE_SECURE === "true",
  sameSite: "strict",
  path: "/api/v1/auth",
  maxAge: 7 * 24 * 60 * 60 * 1000,
});
function verifyOrigin(origin?: string) {
  if (origin && origin !== process.env.APP_WEB_URL)
    throw new HttpException({ code: "INVALID_ORIGIN" }, 403);
}

@Controller("api/v1/auth")
class AuthController implements OnModuleInit {
  private identity!: IdentityClient;
  constructor(@Inject("IDENTITY") private readonly client: ClientGrpc) {}
  onModuleInit() {
    this.identity = authenticatedClient(
      this.client.getService<IdentityClient>("IdentityService"),
    );
  }
  private async call(result: Observable<unknown>) {
    try {
      return await firstValueFrom(result);
    } catch (error) {
      const e = error as { code?: number; details?: string };
      const codes: Record<number, number> = {
        [status.INVALID_ARGUMENT]: 400,
        [status.ALREADY_EXISTS]: 409,
        [status.UNAUTHENTICATED]: 401,
        [status.PERMISSION_DENIED]: 403,
        [status.UNAVAILABLE]: 503,
      };
      const knownCodes = new Set([
        "EMAIL_ALREADY_REGISTERED",
        "EMAIL_DELIVERY_FAILED",
        "VERIFICATION_TOKEN_INVALID_OR_EXPIRED",
        "INVALID_CREDENTIALS",
        "EMAIL_NOT_VERIFIED",
        "RESET_TOKEN_INVALID_OR_EXPIRED",
        "INVALID_ACCESS_TOKEN",
        "INVALID_REFRESH_TOKEN",
      ]);
      throw new HttpException(
        {
          code:
            e.details && knownCodes.has(e.details)
              ? e.details
              : "SERVICE_UNAVAILABLE",
        },
        codes[e.code ?? -1] ?? HttpStatus.BAD_GATEWAY,
      );
    }
  }
  @Post("register") register(@Body() data: RegisterDto) {
    return this.call(this.identity.register(data));
  }
  @Post("verify-email") verify(@Body() data: VerifyDto) {
    return this.call(this.identity.verifyEmail(data));
  }
  @Post("login") async login(
    @Body() data: LoginDto,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    verifyOrigin(origin);
    const reply = (await this.call(this.identity.login(data))) as SessionReply;
    response.cookie("bamind_refresh", reply.refreshToken, cookieOptions());
    return {
      accessToken: reply.accessToken,
      tokenType: reply.tokenType,
      expiresIn: reply.expiresIn,
    };
  }
  @Post("refresh") async refresh(
    @Headers("cookie") cookie: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    verifyOrigin(origin);
    const values = (cookie ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith("bamind_refresh="));
    const token =
      values.length === 1 ? values[0].slice("bamind_refresh=".length) : "";
    if (!/^[a-f0-9]{64}$/.test(token))
      throw new HttpException({ code: "INVALID_REFRESH_TOKEN" }, 401);
    const reply = (await this.call(
      this.identity.refresh({ token }),
    )) as SessionReply;
    response.cookie("bamind_refresh", reply.refreshToken, cookieOptions());
    return {
      accessToken: reply.accessToken,
      tokenType: reply.tokenType,
      expiresIn: reply.expiresIn,
    };
  }
  @Post("resend-verification") resendVerification(@Body() data: EmailDto) {
    return this.call(this.identity.resendVerification(data));
  }
  @Post("forgot-password") forgotPassword(@Body() data: EmailDto) {
    return this.call(this.identity.forgotPassword(data));
  }
  @Post("reset-password") resetPassword(@Body() data: ResetPasswordDto) {
    return this.call(this.identity.resetPassword(data));
  }
  @Post("logout") async logout(
    @Headers("authorization") authorization: string | undefined,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const match = /^Bearer ([^\s]+)$/.exec(authorization ?? "");
    if (!match)
      throw new HttpException(
        { code: "INVALID_ACCESS_TOKEN" },
        HttpStatus.UNAUTHORIZED,
      );
    const result = await this.call(
      this.identity.logout({ accessToken: match[1] }),
    );
    response.clearCookie("bamind_refresh", {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === "true",
      sameSite: "strict",
      path: "/api/v1/auth",
    });
    return result;
  }
}

type WorkspaceClient = {
  getWorkspace(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  updateWorkspace(data: {
    actorId: string;
    workspaceId: string;
    name: string;
    goal: string;
    description: string;
  }): Observable<unknown>;
  createWorkspace(data: {
    actorId: string;
    name: string;
    goal: string;
    description: string;
  }): Observable<unknown>;
  listWorkspaces(data: { actorId: string }): Observable<unknown>;
};
@Controller("api/v1/workspaces")
class WorkspaceController implements OnModuleInit {
  private identity!: IdentityClient;
  private workspace!: WorkspaceClient;
  constructor(
    @Inject("IDENTITY") private readonly identityClient: ClientGrpc,
    @Inject("WORKSPACE") private readonly workspaceClient: ClientGrpc,
  ) {}
  onModuleInit() {
    this.identity = authenticatedClient(
      this.identityClient.getService<IdentityClient>("IdentityService"),
    );
    this.workspace = authenticatedClient(
      this.workspaceClient.getService<WorkspaceClient>("WorkspaceService"),
    );
  }
  private async actor(authorization?: string): Promise<string> {
    const match = /^Bearer ([^\s]+)$/.exec(authorization ?? "");
    if (!match) throw new HttpException({ code: "INVALID_ACCESS_TOKEN" }, 401);
    try {
      const principal = (await firstValueFrom(
        this.identity
          .validateAccess({ accessToken: match[1] })
          .pipe(timeout(5000)),
      )) as { userId: string };
      if (!principal.userId) throw new Error("Invalid principal");
      return principal.userId;
    } catch (error) {
      if ((error as { code?: number }).code === status.UNAUTHENTICATED)
        throw new HttpException({ code: "INVALID_ACCESS_TOKEN" }, 401);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  @Post() async create(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: CreateWorkspaceDto,
  ) {
    const actorId = await this.actor(authorization);
    try {
      return await firstValueFrom(
        this.workspace
          .createWorkspace({
            actorId,
            name: body.name,
            goal: body.goal,
            description: body.description ?? "",
          })
          .pipe(timeout(5000)),
      );
    } catch (error) {
      if ((error as { code?: number }).code === status.INVALID_ARGUMENT)
        throw new HttpException({ code: "INVALID_WORKSPACE" }, 400);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  @Get() async list(@Headers("authorization") authorization?: string) {
    const actorId = await this.actor(authorization);
    try {
      return await firstValueFrom(
        this.workspace.listWorkspaces({ actorId }).pipe(timeout(5000)),
      );
    } catch {
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  @Get(":workspaceId") async get(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    const actorId = await this.actor(authorization);
    try {
      return await firstValueFrom(
        this.workspace
          .getWorkspace({ actorId, workspaceId })
          .pipe(timeout(5000)),
      );
    } catch (error) {
      if ((error as { code?: number }).code === status.NOT_FOUND)
        throw new HttpException({ code: "WORKSPACE_NOT_FOUND" }, 404);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  @Put(":workspaceId") async update(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Body() body: CreateWorkspaceDto,
  ) {
    const actorId = await this.actor(authorization);
    try {
      return await firstValueFrom(
        this.workspace
          .updateWorkspace({
            actorId,
            workspaceId,
            name: body.name,
            goal: body.goal,
            description: body.description ?? "",
          })
          .pipe(timeout(5000)),
      );
    } catch (error) {
      const code = (error as { code?: number }).code;
      if (code === status.NOT_FOUND)
        throw new HttpException({ code: "WORKSPACE_NOT_FOUND" }, 404);
      if (code === status.INVALID_ARGUMENT)
        throw new HttpException({ code: "INVALID_WORKSPACE" }, 400);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
}

@Module({
  imports: [
    ClientsModule.register([
      {
        name: "IDENTITY",
        transport: Transport.GRPC,
        options: {
          package: "identity",
          protoPath: protoPath(),
          url: identityAddress(),
        },
      },
      {
        name: "WORKSPACE",
        transport: Transport.GRPC,
        options: {
          package: "workspace",
          protoPath: join(process.cwd(), "proto/workspace.proto"),
          url: process.env.WORKSPACE_GRPC_ADDRESS || "127.0.0.1:50052",
        },
      },
    ]),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }]),
  ],
  controllers: [AuthController, WorkspaceController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class GatewayModule {}
async function bootstrap() {
  internalSecret();
  const app = await NestFactory.create(GatewayModule);
  app.use(helmet());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  if (process.env.APP_WEB_URL)
    app.enableCors({ origin: process.env.APP_WEB_URL, credentials: true });
  await app.listen(Number(process.env.GATEWAY_PORT || 3001));
}
void bootstrap();
