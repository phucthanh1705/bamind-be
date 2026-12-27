import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { MongooseModule } from "@nestjs/mongoose";
import { MicroserviceOptions, Transport } from "@nestjs/microservices";
import { IdentityController } from "./identity.controller";
import { IdentityService } from "./identity.service";
import { UserSchema } from "./user.schema";
import { internalSecret } from "../../../libs/shared/grpc-auth";
import {
  identityAddress,
  protoPath,
  mongoUri,
} from "../../../libs/shared/config";

@Module({
  imports: [
    MongooseModule.forRoot(mongoUri("AUTH_DB_NAME")),
    MongooseModule.forFeature([{ name: "User", schema: UserSchema }]),
    JwtModule.register({}),
  ],
  controllers: [IdentityController],
  providers: [IdentityService],
})
class IdentityModule {}

async function bootstrap() {
  internalSecret();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    IdentityModule,
    {
      transport: Transport.GRPC,
      options: {
        package: "identity",
        protoPath: protoPath(),
        url: process.env.IDENTITY_GRPC_BIND || identityAddress(),
      },
    },
  );
  await app.listen();
}
void bootstrap();
