import "reflect-metadata";
import {
  Logger,
  Header,
  HttpCode,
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
  Delete,
  Param,
  Res,
  ValidationPipe,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { ClientGrpc, ClientsModule, Transport } from "@nestjs/microservices";
import { APP_GUARD } from "@nestjs/core";
import { Throttle, ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import {
  IsUUID,
  IsEmail,
  isEmail,
  IsString,
  IsOptional,
  Length,
  Matches,
  MaxLength,
  IsNumber,
  IsInt,
  Min,
  Max,
  IsIn,
} from "class-validator";
import { firstValueFrom, Observable, timeout } from "rxjs";
import { status } from "@grpc/grpc-js";
import { attachPreviews, workspaceTracker } from "./previews";
import helmet from "helmet";
import { Meetings, MeetingError } from "./meetings";
import { cloudMedia } from "./livekit";
import { consumeWorkspaceBudget } from "./ai-provider";
import { CanvasDrafts, generateSuggestions } from "./ai-suggestions";
import { CanvasEvents, type CanvasEvent } from "./canvas-events";
import { identityAddress, protoPath } from "../../../libs/shared/config";
import { join } from "node:path";
import {
  authenticatedClient,
  internalSecret,
} from "../../../libs/shared/grpc-auth";

function reportWorkspaceFailure(stage: string, error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  Logger.warn(
    stage +
      " failed: " +
      (typeof code === "number"
        ? "gRPC " + code
        : error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "unknown"),
    "WorkspaceGateway",
  );
}

class LoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(8, 128) password!: string;
}
class GoogleLoginDto {
  @IsString() @Length(1, 8192) token!: string;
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
class InvitationDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
}
class NoteDto {
  @IsString() @Length(1, 200) @Matches(/\S/) title!: string;
  @IsOptional() @IsString() @MaxLength(10000) content?: string;
  @IsNumber() x!: number;
  @IsNumber() y!: number;
}
class UpdateNoteDto extends NoteDto {
  @IsInt() @Min(1) expectedVersion!: number;
}
class DeleteEntityDto {
  @IsInt() @Min(1) expectedVersion!: number;
}
class TaskDto {
  @IsString() @Length(1, 200) @Matches(/\S/) title!: string;
  @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsString() dueDate?: string;
}
class UpdateTaskDto extends TaskDto {
  @IsString() @IsIn(["todo", "in_progress", "done"]) status!: string;
  @IsInt() @Min(1) expectedVersion!: number;
}
class CanvasLayoutDto {
  @IsString() @MaxLength(80000) layout!: string;
  @IsInt() @Min(0) expectedVersion!: number;
}
class AttachmentDto {
  @IsString() @Length(1, 255) @Matches(/\S/) name!: string;
  @IsString()
  @IsIn([
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "application/pdf",
    "text/plain",
  ])
  mimeType!: string;
  @IsString() @Length(1, 700000) data!: string;
}
class TeamDto {
  @IsIn(["invite", "revoke", "accept", "decline", "remove", "read"])
  action!: string;
  @IsString() @Length(1, 254) target!: string;
}
class ConfirmSuggestionDto {
  @IsUUID("4") suggestionId!: string;
  @IsNumber() x!: number;
  @IsNumber() y!: number;
  @IsInt() @Min(0) @Max(2147483647) expectedVersion!: number;
}
class AiSuggestionDto {
  @IsString() @IsIn(["next_steps", "subtasks", "criteria"]) scenario!:
    "next_steps" | "subtasks" | "criteria";
  @IsOptional() @IsString() @Matches(/^[a-f0-9]{24}$/i) noteId?: string;
}
type IdentityClient = {
  sendInvitation(data: { email: string }): Observable<unknown>;
  googleLogin(data: { token: string }): Observable<SessionReply>;
  verifyEmail(data: VerifyDto): Observable<unknown>;
  login(data: LoginDto): Observable<SessionReply>;
  refresh(data: { token: string }): Observable<SessionReply>;
  resendVerification(data: EmailDto): Observable<unknown>;
  forgotPassword(data: EmailDto): Observable<unknown>;
  resetPassword(data: ResetPasswordDto): Observable<unknown>;
  validateAccess(data: {
    accessToken: string;
  }): Observable<{ userId: string; email: string; roles: string[] }>;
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
type EventResponse = {
  writeHead(status: number, headers: Record<string, string>): void;
  write(data: string): boolean;
  end(): void;
  on(event: "close", callback: () => void): void;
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
        "GOOGLE_LOGIN_FAILED",
        "GOOGLE_EMAIL_IN_USE",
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
  @Post("register") register() {
    throw new HttpException({ code: "REGISTRATION_DISABLED" }, 410);
  }
  @Post("google") async googleLogin(
    @Body() data: GoogleLoginDto,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    if (!origin || origin !== process.env.APP_WEB_URL)
      throw new HttpException({ code: "INVALID_ORIGIN" }, 403);
    const reply = (await this.call(
      this.identity.googleLogin(data),
    )) as SessionReply;
    response.cookie("bamind_refresh", reply.refreshToken, cookieOptions());
    return {
      accessToken: reply.accessToken,
      tokenType: reply.tokenType,
      expiresIn: reply.expiresIn,
    };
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
  inbox(data: { actorId: string; email: string }): Observable<unknown>;
  manageTeam(data: {
    actorId: string;
    email: string;
    workspaceId: string;
    action: string;
    target: string;
  }): Observable<unknown>;
  listAttachments(data: Record<string, unknown>): Observable<unknown>;
  createAttachment(data: Record<string, unknown>): Observable<unknown>;
  deleteAttachment(data: Record<string, unknown>): Observable<unknown>;
  getCanvasLayout(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  putCanvasLayout(data: {
    actorId: string;
    workspaceId: string;
    layout: string;
    expectedVersion: number;
  }): Observable<unknown>;
  listMembers(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  createInvitation(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  revokeInvitation(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  acceptInvitation(data: {
    actorId: string;
    token: string;
  }): Observable<unknown>;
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
  listNotes(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  confirmSuggestion(data: Record<string, unknown>): Observable<unknown>;
  createNote(data: Record<string, unknown>): Observable<unknown>;
  updateNote(data: Record<string, unknown>): Observable<unknown>;
  deleteNote(data: Record<string, unknown>): Observable<unknown>;
  listTasks(data: {
    actorId: string;
    workspaceId: string;
  }): Observable<unknown>;
  createTask(data: Record<string, unknown>): Observable<unknown>;
  updateTask(data: Record<string, unknown>): Observable<unknown>;
  deleteTask(data: Record<string, unknown>): Observable<unknown>;
  convertNoteToTask(data: Record<string, unknown>): Observable<unknown>;
};
class MeetingSessionDto {
  @IsUUID("4") sessionId!: string;
}
class EmptyJoinDto {}
const media = cloudMedia();
const meetings = media ? new Meetings(media) : undefined;
@Throttle({ default: { getTracker: workspaceTracker } })
@Controller("api/v1/workspaces")
class WorkspaceController implements OnModuleInit {
  private identity!: IdentityClient;
  private workspace!: WorkspaceClient;
  constructor(
    @Inject("IDENTITY") private readonly identityClient: ClientGrpc,
    @Inject("WORKSPACE") private readonly workspaceClient: ClientGrpc,
    private readonly events: CanvasEvents,
  ) {}
  onModuleInit() {
    this.identity = authenticatedClient(
      this.identityClient.getService<IdentityClient>("IdentityService"),
    );
    this.workspace = authenticatedClient(
      this.workspaceClient.getService<WorkspaceClient>("WorkspaceService"),
    );
  }
  private timer?: ReturnType<typeof setInterval>;
  onApplicationBootstrap() {
    if (meetings)
      this.timer = setInterval(
        () =>
          void meetings
            .reconcile()
            .catch(() => Logger.warn("Meeting reconciliation failed")),
        15000,
      );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async meetingMember(auth: string | undefined, workspaceId: string) {
    const user = await this.actor(auth);
    const workspace = workspaceId.toLowerCase();
    await this.entityCall(
      this.workspace.getWorkspace({ actorId: user, workspaceId: workspace }),
    );
    return {
      user,
      workspace,
      check: async () =>
        (await this.authorizePreview(auth!, workspace)) === user,
    };
  }
  private async meeting<T>(
    action: (service: Meetings) => Promise<T>,
  ): Promise<T> {
    try {
      if (meetings) return await action(meetings);
    } catch (error) {
      if (error instanceof MeetingError)
        throw new HttpException({ code: error.message }, 409);
    }
    throw new HttpException({ code: "MEETING_UNAVAILABLE" }, 503);
  }
  @Get(":workspaceId/meeting/status")
  @Header("Cache-Control", "no-store")
  async meetingStatus(
    @Headers("authorization") auth: string | undefined,
    @Param("workspaceId") id: string,
  ) {
    const member = await this.meetingMember(auth, id);
    return this.meeting((m) => m.status(member));
  }
  @Post(":workspaceId/meeting/join")
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async meetingJoin(
    @Headers("authorization") auth: string | undefined,
    @Param("workspaceId") id: string,
    @Body() body: EmptyJoinDto,
  ) {
    if (Object.keys(body).length)
      throw new HttpException({ code: "INVALID_ENTITY" }, 400);
    const member = await this.meetingMember(auth, id);
    return this.meeting((m) => m.join(member));
  }
  @Post(":workspaceId/meeting/heartbeat")
  @HttpCode(204)
  async meetingHeartbeat(
    @Headers("authorization") auth: string | undefined,
    @Param("workspaceId") id: string,
    @Body() body: MeetingSessionDto,
  ) {
    const member = await this.meetingMember(auth, id);
    return this.meeting(async (m) => m.heartbeat(member, body.sessionId));
  }
  @Post(":workspaceId/meeting/leave")
  @HttpCode(204)
  async meetingLeave(
    @Headers("authorization") auth: string | undefined,
    @Param("workspaceId") id: string,
    @Body() body: MeetingSessionDto,
  ) {
    const member = await this.meetingMember(auth, id);
    return this.meeting((m) => m.leave(member, body.sessionId));
  }
  async authorizePreview(auth: string, workspaceId: string) {
    const actorId = await this.actor(auth);
    await this.entityCall(
      this.workspace.getWorkspace({ actorId, workspaceId }),
    );
    return actorId;
  }
  private async actor(authorization?: string) {
    return (await this.principal(authorization)).userId;
  }
  private async principal(authorization?: string) {
    const match = /^Bearer ([^\s]+)$/.exec(authorization ?? "");
    if (!match) throw new HttpException({ code: "INVALID_ACCESS_TOKEN" }, 401);
    try {
      const principal = (await firstValueFrom(
        this.identity
          .validateAccess({ accessToken: match[1] })
          .pipe(timeout(5000)),
      )) as { userId: string; email: string };
      if (!principal.userId) throw new Error("Invalid principal");
      return principal;
    } catch (error) {
      if ((error as { code?: number }).code === status.UNAUTHENTICATED)
        throw new HttpException({ code: "INVALID_ACCESS_TOKEN" }, 401);
      reportWorkspaceFailure("validateAccess", error);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  private async invitationCall(result: Observable<unknown>) {
    try {
      return await firstValueFrom(result.pipe(timeout(5000)));
    } catch (error) {
      const code = (error as { code?: number }).code;
      if (code === status.NOT_FOUND)
        throw new HttpException({ code: "WORKSPACE_NOT_FOUND" }, 404);
      if (code === status.INVALID_ARGUMENT)
        throw new HttpException({ code: "INVITATION_INVALID_OR_EXPIRED" }, 400);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  private async entityCall(result: Observable<unknown>) {
    try {
      return await firstValueFrom(result.pipe(timeout(5000)));
    } catch (error) {
      const code = (error as { code?: number; details?: string }).code;
      const detail = (error as { details?: string }).details;
      if (code === status.NOT_FOUND)
        throw new HttpException({ code: detail || "ENTITY_NOT_FOUND" }, 404);
      if (code === status.ABORTED)
        throw new HttpException({ code: "VERSION_CONFLICT" }, 409);
      if (code === status.INVALID_ARGUMENT)
        throw new HttpException({ code: detail || "INVALID_ENTITY" }, 400);
      throw new HttpException({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  }
  @Throttle({
    default: { limit: 60, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get(":workspaceId/canvas/events")
  async canvasEvents(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Res() response: EventResponse,
  ) {
    const actorId = await this.actor(authorization);
    await this.entityCall(
      this.workspace.getWorkspace({ actorId, workspaceId }),
    );
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      response.end();
    };
    const send = (event: CanvasEvent) => {
      void (async () => {
        try {
          const current = await this.actor(authorization);
          if (current !== actorId) throw new Error("Principal changed");
          await this.entityCall(
            this.workspace.getWorkspace({ actorId, workspaceId }),
          );
          if (!closed && !response.write(`data: ${JSON.stringify(event)}\n\n`))
            close();
        } catch {
          close();
        }
      })();
    };
    const unsubscribe = this.events.subscribe(workspaceId, send);
    let checking = false;
    const heartbeat = setInterval(() => {
      if (checking) return;
      checking = true;
      void (async () => {
        try {
          const current = await this.actor(authorization);
          if (current !== actorId) throw new Error("Principal changed");
          await this.entityCall(
            this.workspace.getWorkspace({ actorId, workspaceId }),
          );
          if (!closed && !response.write(": heartbeat\n\n")) close();
        } catch {
          close();
        } finally {
          checking = false;
        }
      })();
    }, 20000);
    response.on("close", close);
    response.write('data: {"type":"ready"}\n\n');
  }
  @Throttle({ default: { limit: 8, ttl: 60000, getTracker: workspaceTracker } })
  @Post(":workspaceId/ai/suggest")
  async suggest(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Body() body: AiSuggestionDto,
  ) {
    workspaceId = workspaceId.toLowerCase();
    const actorId = await this.actor(authorization);
    const workspace = (await this.entityCall(
      this.workspace.getWorkspace({ actorId, workspaceId }),
    )) as { goal: string };
    const sourceId = body.noteId?.toLowerCase();
    let title = workspace.goal;
    let content = "";
    {
      const reply = (await this.entityCall(
        this.workspace.listNotes({ actorId, workspaceId }),
      )) as { notes: Array<{ id: string; title: string; content: string }> };
      const note = sourceId
        ? (reply.notes ?? []).find((item) => item.id === sourceId)
        : { id: "__goal__", title: workspace.goal, content: "" };
      if (!note) throw new HttpException({ code: "NOTE_NOT_FOUND" }, 404);
      title = note.title;
      const saved = (await this.entityCall(
        this.workspace.getCanvasLayout({ actorId, workspaceId }),
      )) as { layout: string };
      const layout = JSON.parse(saved.layout || "{}") as {
        nodeMeta?: Record<
          string,
          {
            parentId?: string;
            criteria: { text: string; done: boolean; blocker?: boolean }[];
          }
        >;
        connectors?: { fromId: string; toId: string }[];
      };
      const meta = layout.nodeMeta?.[note.id];
      const related = new Set([
        meta?.parentId,
        ...(layout.connectors ?? [])
          .filter((c) => c.toId === note.id)
          .map((c) => c.fromId),
      ]);
      const previous = (reply.notes ?? [])
        .filter((n) => related.has(n.id))
        .slice(0, 4)
        .map((n) => n.title.slice(0, 100));
      const children = (reply.notes ?? []).filter(
        (n) => layout.nodeMeta?.[n.id]?.parentId === note.id,
      );
      const open = [
        ...(meta?.criteria ?? []),
        ...children.flatMap((n) => layout.nodeMeta?.[n.id]?.criteria ?? []),
      ]
        .filter((c) => !c.done)
        .sort((a, b) => Number(!!b.blocker) - Number(!!a.blocker))
        .slice(0, 4)
        .map((c) => ({ blocker: !!c.blocker, text: c.text.slice(0, 120) }));
      content = JSON.stringify({
        open,
        previous,
        children: children.slice(0, 4).map((n) => n.title.slice(0, 70)),
        description: (note.content ?? "").slice(0, 550),
      });
    }
    consumeWorkspaceBudget(workspaceId);
    const result = await generateSuggestions({
      scenario: body.scenario,
      goal: workspace.goal,
      title,
      content,
    });
    this.drafts.remember(
      actorId,
      workspaceId,
      sourceId ?? "__goal__",
      result.suggestions,
    );
    return result;
  }
  private readonly drafts = new CanvasDrafts();
  @Post(":workspaceId/ai/confirm")
  @HttpCode(200)
  async confirmSuggestion(
    @Headers("authorization") auth: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Body() body: ConfirmSuggestionDto,
  ) {
    workspaceId = workspaceId.toLowerCase();
    const actorId = await this.actor(auth);
    const draft = this.drafts.resolve(actorId, workspaceId, body.suggestionId);
    const result = (await this.entityCall(
      this.workspace.confirmSuggestion({
        ...draft,
        x: body.x,
        y: body.y,
        expectedVersion: body.expectedVersion,
      }),
    )) as {
      note: { id: string; version: number };
      canvas: { layout: string; version: number };
    };
    this.events.publish(workspaceId, {
      type: "notes",
      noteId: result.note.id,
      version: result.note.version,
    });
    this.events.publish(workspaceId, {
      type: "layout",
      version: result.canvas.version,
    });
    return result;
  }
  @Throttle({
    default: { limit: 90, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get(":workspaceId/notes/:noteId/attachments")
  async listAttachments(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("noteId") noteId: string,
  ) {
    return this.entityCall(
      this.workspace.listAttachments({
        actorId: await this.actor(authorization),
        workspaceId,
        noteId,
      }),
    );
  }
  @Post(":workspaceId/notes/:noteId/attachments") async createAttachment(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("noteId") noteId: string,
    @Body() body: AttachmentDto,
  ) {
    const result = await this.entityCall(
      this.workspace.createAttachment({
        actorId: await this.actor(authorization),
        workspaceId,
        noteId,
        ...body,
      }),
    );
    this.events.publish(workspaceId, { type: "attachments", noteId });
    return result;
  }
  @Delete(":workspaceId/notes/:noteId/attachments/:attachmentId")
  async deleteAttachment(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("noteId") noteId: string,
    @Param("attachmentId") attachmentId: string,
  ) {
    const result = await this.entityCall(
      this.workspace.deleteAttachment({
        actorId: await this.actor(authorization),
        workspaceId,
        noteId,
        attachmentId,
      }),
    );
    this.events.publish(workspaceId, { type: "attachments", noteId });
    return result;
  }
  @Throttle({
    default: { limit: 60, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get(":workspaceId/canvas/layout")
  async getCanvasLayout(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    return this.entityCall(
      this.workspace.getCanvasLayout({
        actorId: await this.actor(authorization),
        workspaceId,
      }),
    );
  }
  @Throttle({
    default: { limit: 60, ttl: 60000, getTracker: workspaceTracker },
  })
  @Put(":workspaceId/canvas/layout")
  async putCanvasLayout(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Body() body: CanvasLayoutDto,
  ) {
    const result = await this.entityCall(
      this.workspace.putCanvasLayout({
        actorId: await this.actor(authorization),
        workspaceId,
        ...body,
      }),
    );
    this.events.publish(workspaceId, {
      type: "layout",
      version: (result as { version: number }).version,
    });
    return result;
  }
  @Throttle({
    default: { limit: 90, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get(":workspaceId/notes")
  async listNotes(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    return this.entityCall(
      this.workspace.listNotes({
        actorId: await this.actor(authorization),
        workspaceId,
      }),
    );
  }
  @Post(":workspaceId/notes") async createNote(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Body() body: NoteDto,
  ) {
    const result = await this.entityCall(
      this.workspace.createNote({
        actorId: await this.actor(authorization),
        workspaceId,
        title: body.title,
        content: body.content ?? "",
        x: body.x,
        y: body.y,
      }),
    );
    this.events.publish(workspaceId, { type: "notes" });
    return result;
  }
  @Throttle({
    default: { limit: 90, ttl: 60000, getTracker: workspaceTracker },
  })
  @Put(":workspaceId/notes/:noteId")
  async updateNote(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("noteId") noteId: string,
    @Body() body: UpdateNoteDto,
  ) {
    const result = await this.entityCall(
      this.workspace.updateNote({
        actorId: await this.actor(authorization),
        workspaceId,
        noteId,
        title: body.title,
        content: body.content ?? "",
        x: body.x,
        y: body.y,
        expectedVersion: body.expectedVersion,
      }),
    );
    this.events.publish(workspaceId, { type: "notes" });
    return result;
  }
  @Delete(":workspaceId/notes/:noteId") async deleteNote(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("noteId") noteId: string,
    @Body() body: DeleteEntityDto,
  ) {
    const result = await this.entityCall(
      this.workspace.deleteNote({
        actorId: await this.actor(authorization),
        workspaceId,
        entityId: noteId,
        expectedVersion: body.expectedVersion,
      }),
    );
    this.events.publish(workspaceId, { type: "notes" });
    return result;
  }
  @Throttle({
    default: { limit: 90, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get(":workspaceId/tasks")
  async listTasks(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    return this.entityCall(
      this.workspace.listTasks({
        actorId: await this.actor(authorization),
        workspaceId,
      }),
    );
  }
  @Post(":workspaceId/tasks") async createTask(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Body() body: TaskDto,
  ) {
    const result = await this.entityCall(
      this.workspace.createTask({
        actorId: await this.actor(authorization),
        workspaceId,
        title: body.title,
        description: body.description ?? "",
        assigneeId: body.assigneeId ?? "",
        dueDate: body.dueDate ?? "",
      }),
    );
    this.events.publish(workspaceId, { type: "tasks" });
    const assigned = (result as { assigneeId?: string }).assigneeId;
    if (assigned) this.events.publish("user:" + assigned, { type: "tasks" });
    return result;
  }
  @Put(":workspaceId/tasks/:taskId") async updateTask(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("taskId") taskId: string,
    @Body() body: UpdateTaskDto,
  ) {
    const result = await this.entityCall(
      this.workspace.updateTask({
        actorId: await this.actor(authorization),
        workspaceId,
        taskId,
        title: body.title,
        description: body.description ?? "",
        assigneeId: body.assigneeId ?? "",
        dueDate: body.dueDate ?? "",
        status: body.status,
        expectedVersion: body.expectedVersion,
      }),
    );
    this.events.publish(workspaceId, { type: "tasks" });
    const assigned = (result as { assigneeId?: string }).assigneeId;
    if (assigned) this.events.publish("user:" + assigned, { type: "tasks" });
    return result;
  }
  @Delete(":workspaceId/tasks/:taskId") async deleteTask(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("taskId") taskId: string,
    @Body() body: DeleteEntityDto,
  ) {
    const result = await this.entityCall(
      this.workspace.deleteTask({
        actorId: await this.actor(authorization),
        workspaceId,
        entityId: taskId,
        expectedVersion: body.expectedVersion,
      }),
    );
    this.events.publish(workspaceId, { type: "tasks" });
    const assigned = (result as { assigneeId?: string }).assigneeId;
    if (assigned) this.events.publish("user:" + assigned, { type: "tasks" });
    return result;
  }
  @Post(":workspaceId/notes/:noteId/convert-to-task") async convertNoteToTask(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
    @Param("noteId") noteId: string,
    @Body() body: TaskDto,
  ) {
    const result = await this.entityCall(
      this.workspace.convertNoteToTask({
        actorId: await this.actor(authorization),
        workspaceId,
        noteId,
        title: body.title,
        description: body.description ?? "",
        assigneeId: body.assigneeId ?? "",
        dueDate: body.dueDate ?? "",
      }),
    );
    this.events.publish(workspaceId, { type: "tasks" });
    const assigned = (result as { assigneeId?: string }).assigneeId;
    if (assigned) this.events.publish("user:" + assigned, { type: "tasks" });
    return result;
  }
  @Throttle({
    default: { limit: 90, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get("notifications/:mode")
  async inbox(
    @Headers("authorization") auth: string,
    @Param("mode") mode: string,
  ) {
    const { userId: actorId, email } = await this.principal(auth);
    if (mode === "wait") {
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          offEmail();
          offActor();
          resolve();
        };
        const timer = setTimeout(finish, 20000);
        const offEmail = this.events.subscribe("email:" + email, finish);
        const offActor = this.events.subscribe("user:" + actorId, finish);
      });
      if ((await this.actor(auth)) !== actorId)
        throw new HttpException({ code: "INVALID_ACCESS_TOKEN" }, 401);
    }
    return this.entityCall(this.workspace.inbox({ actorId, email }));
  }
  @Throttle({
    default: { limit: 10, ttl: 60000, getTracker: workspaceTracker },
  })
  @Post(":workspaceId/team")
  async team(
    @Headers("authorization") auth: string,
    @Param("workspaceId") workspaceId: string,
    @Body() body: TeamDto,
  ) {
    const { userId: actorId, email } = await this.principal(auth);
    const { action } = body;
    const target = body.target.trim().toLowerCase();
    if ((action === "invite" || action === "revoke") && !isEmail(target))
      throw new HttpException({ code: "INVALID_EMAIL" }, 400);
    const result = await this.entityCall(
      this.workspace.manageTeam({
        actorId,
        email,
        workspaceId,
        action,
        target,
      }),
    );
    if (action === "invite" || action === "revoke")
      this.events.publish("email:" + target, { type: "membership" });
    else this.events.publish("user:" + actorId, { type: "membership" });
    if (action === "remove")
      this.events.publish("user:" + target, { type: "membership" });
    if (action === "accept" || action === "remove" || action === "decline")
      this.events.publish(workspaceId, { type: "membership" });
    if (action === "invite") {
      try {
        await firstValueFrom(
          this.identity.sendInvitation({ email: target }).pipe(timeout(12000)),
        );
      } catch {
        return { message: "INBOX_ONLY" };
      }
    }
    return result;
  }
  @Throttle({
    default: { limit: 60, ttl: 60000, getTracker: workspaceTracker },
  })
  @Get(":workspaceId/members")
  async listMembers(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    return this.invitationCall(
      this.workspace.listMembers({
        actorId: await this.actor(authorization),
        workspaceId,
      }),
    );
  }
  @Post("invitations/accept") async acceptInvitation(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: InvitationDto,
  ) {
    const accepted = await this.invitationCall(
      this.workspace.acceptInvitation({
        actorId: await this.actor(authorization),
        token: body.token,
      }),
    );
    this.events.publish((accepted as { id: string }).id, {
      type: "membership",
    });
    return accepted;
  }
  @Post(":workspaceId/invitations") async createInvitation(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    return this.invitationCall(
      this.workspace.createInvitation({
        actorId: await this.actor(authorization),
        workspaceId,
      }),
    );
  }
  @Delete(":workspaceId/invitations") async revokeInvitation(
    @Headers("authorization") authorization: string | undefined,
    @Param("workspaceId") workspaceId: string,
  ) {
    return this.invitationCall(
      this.workspace.revokeInvitation({
        actorId: await this.actor(authorization),
        workspaceId,
      }),
    );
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
        this.workspace.listWorkspaces({ actorId }).pipe(timeout(10000)),
      );
    } catch (error) {
      reportWorkspaceFailure("listWorkspaces", error);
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
  providers: [CanvasEvents, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class GatewayModule {}
async function bootstrap() {
  internalSecret();
  const app = await NestFactory.create<NestExpressApplication>(GatewayModule);
  app.useBodyParser("json", { limit: "800kb" });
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
  const controller = app.get(WorkspaceController);
  attachPreviews(app.getHttpServer(), (auth, id) =>
    controller.authorizePreview(auth, id),
  );
  await app.listen(Number(process.env.GATEWAY_PORT || 3001));
}
void bootstrap();
