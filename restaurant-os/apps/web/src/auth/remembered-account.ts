const KEY = "ros.login.account.v5";
export type RememberedAccount = { email: string; name: string };

export function readRememberedAccount(): RememberedAccount | null {
  try {
    const account = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return account &&
      typeof account.email === "string" &&
      account.email.length <= 254 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email) &&
      typeof account.name === "string" &&
      account.name.length <= 120
      ? { email: account.email, name: account.name }
      : null;
  } catch {
    return null;
  }
}

/** Only a confirmed account identity is stored; never a password or token. */
export function rememberAccount(account: RememberedAccount | null) {
  try {
    if (account)
      localStorage.setItem(
        KEY,
        JSON.stringify({
          email: account.email,
          name: account.name.slice(0, 120),
        }),
      );
    else localStorage.removeItem(KEY);
  } catch {
    /* Authentication also works when storage is disabled. */
  }
}
