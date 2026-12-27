import "reflect-metadata";
import { connect, disconnect, model } from "mongoose";
import { UserSchema } from "./user.schema";
import { mongoUri, required } from "../../../libs/shared/config";

/** Operator-only bootstrap; run against a verified account, never exposed over HTTP. */
async function bootstrap() {
  const email = required("BOOTSTRAP_ADMIN_EMAIL").trim().toLowerCase();
  await connect(mongoUri("AUTH_DB_NAME"));
  try {
    const users = model("User", UserSchema);
    const result = await users.updateOne(
      { email, emailVerifiedAt: { $ne: null } },
      { $addToSet: { systemRoles: "admin" }, $inc: { tokenVersion: 1 } },
    );
    if (!result.matchedCount)
      throw new Error(
        "Verified account not found; register and verify it first",
      );
    process.stdout.write(
      "Admin role granted. Existing access tokens have been invalidated.\n",
    );
  } finally {
    await disconnect();
  }
}
bootstrap().catch(() => {
  process.stderr.write(
    "Admin bootstrap failed. Check the configuration and verified account.\n",
  );
  process.exitCode = 1;
});
