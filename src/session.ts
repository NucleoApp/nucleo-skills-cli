import { password, input } from "@inquirer/prompts";

import { ApiError, skillsLogin } from "./api.js";
import { clearCredentials, loadCredentials, saveCredentials } from "./credentials.js";
import { getDevice } from "./device.js";

export interface SkillsSession {
  email: string;
  token: string;
}

function formatLoginError(error: ApiError): string {
  const msg = error.message;

  if (/wrong credentials|authentication/i.test(msg)) {
    return "Wrong email or password. Check your Nucleo credentials and try again.";
  }

  if (/no .+icon|icon family|icon access/i.test(msg)) {
    return "This Nucleo account has no icon family access. A Pro icon license is required.";
  }

  if (error.status === 404 || error.status === 501) {
    return "Could not sign in right now. Please try again later.";
  }

  if (!error.status) {
    return "Could not reach Nucleo. Check your internet connection and try again.";
  }

  return msg;
}

async function promptLogin(emailHint?: string): Promise<SkillsSession> {
  const email =
    emailHint ??
    (await input({
      message: "Nucleo email",
      validate: (v) => (v.includes("@") ? true : "Enter a valid email"),
    }));
  const pwd = await password({ message: "Password", mask: "*" });

  const device = await getDevice();

  let loginResult;
  try {
    loginResult = await skillsLogin(email, pwd, device);
  } catch (error) {
    if (error instanceof ApiError) {
      throw new Error(formatLoginError(error));
    }
    throw error;
  }

  const resolvedEmail = loginResult.email || email;
  await saveCredentials({ email: resolvedEmail, token: loginResult.token });
  console.log(`✓ Signed in as ${resolvedEmail}`);
  console.log(`  Families: ${loginResult.families.join(", ")}`);
  return { email: resolvedEmail, token: loginResult.token };
}

/**
 * Return a skills session. Reuses ~/.nucleo/credentials.json when present.
 * Pass forceLogin=true after an invalid-token release error.
 */
export async function ensureSkillsSession(
  emailHint?: string,
  options: { forceLogin?: boolean } = {},
): Promise<SkillsSession> {
  if (!options.forceLogin) {
    const existing = await loadCredentials();
    if (existing?.token) {
      console.log(`✓ Signed in as ${existing.email}`);
      return { email: existing.email, token: existing.token };
    }
  } else {
    await clearCredentials();
  }

  return promptLogin(emailHint);
}

export function isInvalidTokenError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 400 || error.status === 401) &&
    /token|credentials|authentication/i.test(error.message)
  );
}
