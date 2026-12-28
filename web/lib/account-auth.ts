export const ACCOUNTS_STORAGE = "compassai.accounts";
export const SESSION_STORAGE = "compassai.session";
export const TRIAL_LENGTH_MS = 12 * 60 * 60 * 1000;

export type CompassAccount = {
  email: string;
  phone: string;
  company: string;
  business: string;
  passwordHash: string;
  createdAt: string;
  trialExpiresAt: string;
};

function normalizedEmail(email: string) {
  return email.trim().toLowerCase();
}

function accountsFromStorage() {
  if (typeof window === "undefined") return [] as CompassAccount[];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(ACCOUNTS_STORAGE) || "[]");
    return Array.isArray(parsed) ? parsed as CompassAccount[] : [];
  } catch {
    return [] as CompassAccount[];
  }
}

export async function hashPassword(password: string) {
  const data = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function currentAccount() {
  if (typeof window === "undefined") return null;
  const email = normalizedEmail(window.localStorage.getItem(SESSION_STORAGE) || "");
  return accountsFromStorage().find((account) => normalizedEmail(account.email) === email) ?? null;
}

export async function registerAccount(input: { email: string; phone: string; company: string; business: string; password: string }) {
  if (typeof window === "undefined") throw new Error("Accounts can only be created in a browser.");
  const email = normalizedEmail(input.email);
  const accounts = accountsFromStorage();
  if (accounts.some((account) => normalizedEmail(account.email) === email)) throw new Error("An account with that email already exists. Sign in instead.");
  const now = new Date();
  const account: CompassAccount = {
    email,
    phone: input.phone.trim(),
    company: input.company.trim(),
    business: input.business.trim(),
    passwordHash: await hashPassword(input.password),
    createdAt: now.toISOString(),
    trialExpiresAt: new Date(now.getTime() + TRIAL_LENGTH_MS).toISOString(),
  };
  window.localStorage.setItem(ACCOUNTS_STORAGE, JSON.stringify([...accounts, account]));
  window.localStorage.setItem(SESSION_STORAGE, account.email);
  return account;
}

export async function signInAccount(emailInput: string, password: string) {
  if (typeof window === "undefined") throw new Error("Sign in is only available in a browser.");
  const email = normalizedEmail(emailInput);
  const account = accountsFromStorage().find((item) => normalizedEmail(item.email) === email);
  if (!account || account.passwordHash !== await hashPassword(password)) throw new Error("Email or password is incorrect.");
  window.localStorage.setItem(SESSION_STORAGE, account.email);
  return account;
}

export function signOutAccount() {
  if (typeof window !== "undefined") window.localStorage.removeItem(SESSION_STORAGE);
}
