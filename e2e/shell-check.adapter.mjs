// Adapter for DUWOP's shell contract test (@duwop/app-shell, tools/shell-check/shell-check.mjs). Run it from a folder
// that has playwright installed:
//   node <duwop>/_engine/registry/tools/shell-check/shell-check.mjs http://localhost:8798 <media-trove>/e2e/shell-check.adapter.mjs
// against a throwaway server (empty MEDIATROVE_DATA_DIR). On first use it makes the admin (the first account), an email
// invite, and a member who signs up with it, and marks setup done for both. Live: set MT_ADMIN_EMAIL / MT_ADMIN_PASS
// (and MT_MEMBER_* for the member role, or MT_ROLES=admin to check the admin only).
const who = {
  admin: {
    name: "Ada Admin",
    email: process.env.MT_ADMIN_EMAIL ?? "ada@example.test",
    pass: process.env.MT_ADMIN_PASS ?? "correct-horse-battery",
  },
  member: {
    name: "Bo Friend",
    email: process.env.MT_MEMBER_EMAIL ?? "bo@example.test",
    pass: process.env.MT_MEMBER_PASS ?? "bo-likes-films-a-lot",
  },
};
const live = !!process.env.MT_ADMIN_PASS;
let made = false;

async function api(page, url, method, path, data) {
  const r = await page.request.fetch(`${url}${path}`, {
    method,
    headers: { origin: url, "content-type": "application/json" },
    data,
  });
  if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
  return r.json();
}

/** Test server only: the first account becomes the admin, invites the member by email, the member signs up. */
async function makeAccounts(page, url) {
  const { admin, member } = who;
  await api(page, url, "POST", "/api/auth/sign-up/email", { name: admin.name, email: admin.email, password: admin.pass });
  await api(page, url, "PUT", "/api/settings", { setupComplete: true });
  await api(page, url, "POST", "/api/admin/invites", { email: member.email });
  await page.context().clearCookies();
  await api(page, url, "POST", "/api/auth/sign-up/email", { name: member.name, email: member.email, password: member.pass });
  await api(page, url, "PUT", "/api/settings", { setupComplete: true });
}

export default {
  pages: ["/", "/movies", "/shows", "/anime", "/audiobooks", "/watchlist", "/favorites", "/calendar", "/history", "/plugins", "/import"],
  roles: (process.env.MT_ROLES ?? "admin,member").split(","),
  signIn: async (page, role, url) => {
    const u = url.replace(/\/$/, "");
    if (!live && !made) {
      await makeAccounts(page, u);
      made = true;
    }
    await page.context().clearCookies();
    await page.goto(`${u}/sign-in`);
    await page.getByLabel("Email").fill(who[role].email);
    await page.getByLabel("Password").fill(who[role].pass);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator("header[data-duwop-shell]").first().waitFor();
  },
  signedOut: (page) => page.getByRole("button", { name: "Sign in", exact: true }).isVisible(),
  appDir: new URL("..", import.meta.url).pathname.replace(/\/$/, ""),
};
