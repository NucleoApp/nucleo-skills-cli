import { clearCredentials } from "../credentials.js";
import { credentialsPath } from "../config.js";

export async function runLogout(): Promise<void> {
  await clearCredentials();
  console.log(`✓ Signed out (removed ${credentialsPath()})`);
  console.log("  Local install at ~/.nucleo/skills was kept.");
  console.log("  Run nucleo-skills setup to sign in again.\n");
}
