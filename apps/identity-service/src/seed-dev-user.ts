import "reflect-metadata";
import { connect, disconnect, model } from "mongoose";
import { hashPassword } from "./crypto";
import { UserSchema } from "./user.schema";
import { mongoUri } from "../../../libs/shared/config";

async function seed() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.ALLOW_DEV_USER_SEED !== "true"
  ) {
    throw new Error(
      "Dev user seed requires NODE_ENV=development and ALLOW_DEV_USER_SEED=true",
    );
  }
  await connect(mongoUri("AUTH_DB_NAME"));
  try {
    const users = model("User", UserSchema);
    const accounts = [
      {
        email: "admin@gmail.com",
        name: "Dev Admin",
        password: "Admin123",
        systemRoles: ["admin"],
      },
      {
        email: "user@gmail.com",
        name: "Dev User",
        password: "User1234",
        systemRoles: [],
      },
    ];
    for (const account of accounts) {
      const result = await users.updateOne(
        { email: account.email },
        {
          $setOnInsert: {
            name: account.name,
            email: account.email,
            passwordHash: await hashPassword(account.password),
            emailVerifiedAt: new Date(),
            tokenVersion: 0,
            systemRoles: account.systemRoles,
          },
        },
        { upsert: true },
      );
      process.stdout.write(
        `${account.name}: ${result.upsertedCount ? "created" : "already exists; unchanged"}\n`,
      );
    }
  } finally {
    await disconnect();
  }
}
seed().catch((error: unknown) => {
  process.stderr.write(
    `Dev seed failed: ${error instanceof Error && error.message.startsWith("Dev user seed requires") ? error.message : "check configuration or database access"}\n`,
  );
  process.exitCode = 1;
});
