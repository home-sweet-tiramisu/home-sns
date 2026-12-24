// トークンの持ち主が使える人かを判定する

export function findUser(users, login) {
  if (!login) return null;
  const l = login.toLowerCase();
  return users.find((u) => u.login && u.login.toLowerCase() === l) || null;
}

// GET /user を呼び、使える人なら { login, color } を返す。
// 使えない人なら { allowed: false, login } を返す。401 は AuthError のまま投げる。
export async function checkAccount(gh, users) {
  const me = await gh.getUser();
  const user = findUser(users, me.login);
  if (!user) return { allowed: false, login: me.login };
  return { allowed: true, login: me.login, color: user.color };
}
