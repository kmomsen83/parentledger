/* global firebase */

const firebaseConfig = {
  apiKey: "AIzaSyCf__AkNoLem8waeP6ihOWz1rVNhBUcqzQ",
  authDomain: "parentledger-prod.firebaseapp.com",
  projectId: "parentledger-prod",
  storageBucket: "parentledger-prod.firebasestorage.app",
  messagingSenderId: "884928621500",
  appId: "1:884928621500:web:c07f990f193547bc5899b9",
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const functions = firebase.app().functions("us-central1");

let phoneConfirmation = null;
let recaptchaVerifier = null;
let selectedUid = null;
let backendOk = false;
let pendingAdminInviteToken = null;
let pendingInviteEmail = null;
let phoneSendCooldownUntil = 0;

const $ = (sel) => document.querySelector(sel);
const loginView = $("#login-view");
const inviteAcceptView = $("#invite-accept-view");
const appView = $("#app-view");
const statusEl = $("#status");
const userListEl = $("#user-list");
const detailEl = $("#user-detail");
const auditEl = $("#audit-log");
const refundsEl = $("#refunds-log");
const statsBar = $("#stats-bar");
const connBadge = $("#connection-badge");
const adminInvitesEl = $("#admin-invites-list");
const adminTeamEl = $("#admin-team-list");

function getPendingInviteTokenFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("adminInvite") || sessionStorage.getItem("pendingAdminInvite") || null;
}

function persistInviteToken(token) {
  pendingAdminInviteToken = token;
  if (token) {
    sessionStorage.setItem("pendingAdminInvite", token);
    const url = new URL(window.location.href);
    url.searchParams.set("adminInvite", token);
    window.history.replaceState({}, "", url.pathname + url.search);
  } else {
    sessionStorage.removeItem("pendingAdminInvite");
    const url = new URL(window.location.href);
    url.searchParams.delete("adminInvite");
    window.history.replaceState({}, "", url.pathname + url.search);
  }
}

async function loadInvitePreview(token) {
  try {
    const fn = functions.httpsCallable("adminGetAdminInvite");
    const result = await fn({ token });
    const data = result.data || {};
    pendingInviteEmail = data.email || null;
    const hint = $("#login-invite-hint");
    if (hint && data.email) {
      hint.style.display = "block";
      hint.textContent = `Admin invitation for ${data.email}. Sign in with your ParentLedger phone number, then confirm the email.`;
    }
    if ($("#invite-confirm-email") && data.email) {
      $("#invite-confirm-email").value = data.email;
    }
    if ($("#invite-accept-copy") && data.email) {
      $("#invite-accept-copy").textContent = `Confirm ${data.email} to activate admin access for this account.`;
    }
    return data;
  } catch (err) {
    setStatus(callableError(err), true);
    return null;
  }
}

function showInviteAcceptView() {
  loginView.classList.add("hidden");
  appView.classList.add("hidden");
  inviteAcceptView?.classList.remove("hidden");
}

function showLoginView() {
  inviteAcceptView?.classList.add("hidden");
  appView.classList.add("hidden");
  loginView.classList.remove("hidden");
}

function setStatus(msg, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = msg || "";
  statusEl.className = "alert " + (isError ? "alert--error" : "alert--info");
  statusEl.classList.toggle("hidden", !msg);
}

function callableError(err) {
  const code = String(err?.code || "");
  const msg = String(err?.message || err || "Request failed.");
  if (code.includes("functions/not-found") || code.includes("not-found")) {
    return "Admin Cloud Functions are not reachable. Deploy functions to parentledger-prod.";
  }
  if (code.includes("unauthenticated")) {
    return "Session expired — sign in again.";
  }
  if (code.includes("permission-denied")) {
    return `Permission denied: ${msg}`;
  }
  if (code.includes("internal")) {
    return `Server error: ${msg}`;
  }
  return msg;
}

function setConnectionBadge(ok, detail = "") {
  if (!connBadge) return;
  connBadge.className = "conn-badge " + (ok ? "conn-badge--ok" : "conn-badge--error");
  connBadge.textContent = ok ? `Connected · ${detail || "Firebase"}` : `Disconnected · ${detail || "check functions"}`;
}

function tierBadge(user) {
  const role = String(user.role || "parent").toLowerCase();
  if (role === "attorney") return '<span class="status status--attorney">Attorney</span>';
  if (user.isPremium || user.accessLevel === "lifetime" || user.accessLevel === "subscription") {
    return '<span class="status status--premium">Premium</span>';
  }
  return '<span class="status status--free">Free</span>';
}

function formatTs(value) {
  if (!value) return "—";
  if (value.toDate) return value.toDate().toLocaleString();
  if (typeof value === "number") return new Date(value).toLocaleString();
  if (value._seconds) return new Date(value._seconds * 1000).toLocaleString();
  return String(value);
}

async function callAdmin(name, data) {
  const fn = functions.httpsCallable(name);
  try {
    const result = await fn(data || {});
    return result.data;
  } catch (err) {
    throw new Error(callableError(err));
  }
}

async function checkBackend() {
  try {
    const data = await callAdmin("adminPing");
    backendOk = true;
    setConnectionBadge(true, data.projectId || "parentledger-prod");
    return true;
  } catch (err) {
    backendOk = false;
    setConnectionBadge(false, err.message);
    return false;
  }
}

function phoneAuthErrorMessage(err) {
  const code = String(err?.code || "");
  const msg = String(err?.message || err || "").toLowerCase();
  if (
    code.includes("too-many-requests") ||
    msg.includes("unusual activity") ||
    msg.includes("blocked all requests")
  ) {
    return (
      "Firebase temporarily blocked sign-in from this browser (too many SMS attempts). " +
      "Wait 1–4 hours, use the mobile app, or try a different browser/network. " +
      "Do not keep clicking Send code."
    );
  }
  if (code.includes("captcha-check-failed") || msg.includes("hostname match not found")) {
    return "This site is not authorized for phone sign-in. Use https://parentledger.org/admin";
  }
  if (code.includes("invalid-phone-number")) {
    return "Enter a valid mobile number with area code.";
  }
  return err?.message || "Failed to send code.";
}

function startPhoneSendCooldown(seconds = 90) {
  phoneSendCooldownUntil = Date.now() + seconds * 1000;
  const btn = $("#send-code");
  if (!btn) return;
  btn.disabled = true;
  const tick = () => {
    const left = Math.ceil((phoneSendCooldownUntil - Date.now()) / 1000);
    if (left <= 0) {
      btn.disabled = false;
      btn.textContent = "Send code";
      return;
    }
    btn.textContent = `Wait ${left}s…`;
    setTimeout(tick, 1000);
  };
  tick();
}

function ensureRecaptcha() {
  if (recaptchaVerifier) return recaptchaVerifier;
  recaptchaVerifier = new firebase.auth.RecaptchaVerifier("recaptcha-container", {
    size: "normal",
    callback: () => {},
  });
  return recaptchaVerifier;
}

async function sendPhoneCode() {
  if (Date.now() < phoneSendCooldownUntil) {
    setStatus("Please wait before requesting another code.", true);
    return;
  }
  const raw = $("#phone").value.replace(/[^0-9]/g, "");
  if (raw.length < 10) {
    setStatus("Enter a valid phone number.", true);
    return;
  }
  const e164 = raw.length === 10 ? `+1${raw}` : raw.startsWith("1") && raw.length === 11 ? `+${raw}` : `+${raw}`;
  setStatus("Sending verification code…");
  startPhoneSendCooldown(90);
  try {
    const verifier = ensureRecaptcha();
    phoneConfirmation = await auth.signInWithPhoneNumber(e164, verifier);
    $("#phone-step").classList.add("hidden");
    $("#code-step").classList.remove("hidden");
    setStatus("Code sent. Enter the SMS code below.");
  } catch (err) {
    setStatus(phoneAuthErrorMessage(err), true);
    if (recaptchaVerifier) {
      recaptchaVerifier.clear();
      recaptchaVerifier = null;
    }
  }
}

async function verifyPhoneCode() {
  const code = $("#code").value.trim();
  if (!code || !phoneConfirmation) {
    setStatus("Enter the verification code.", true);
    return;
  }
  setStatus("Verifying…");
  try {
    await phoneConfirmation.confirm(code);
    setStatus("");
  } catch (err) {
    setStatus(err.message || "Invalid code.", true);
  }
}

async function signOut() {
  await auth.signOut();
  selectedUid = null;
  backendOk = false;
}

function renderUserList(users, label) {
  userListEl.innerHTML = "";
  if (!users.length) {
    userListEl.innerHTML = `<p class='meta'>No users found. ${label || ""}</p>`;
    return;
  }
  if (label) {
    const hint = document.createElement("p");
    hint.className = "meta";
    hint.textContent = label;
    userListEl.appendChild(hint);
  }
  const ul = document.createElement("ul");
  ul.className = "user-list";
  users.forEach((u) => {
    const li = document.createElement("li");
    li.dataset.uid = u.uid;
    if (u.uid === selectedUid) li.classList.add("is-active");
    const name = [u.firstName, u.lastName].filter(Boolean).join(" ") || "Unnamed";
    const connHint =
      u.role === "attorney"
        ? '<span class="status status--attorney">Attorney</span>'
        : u.hasCoParent
          ? '<span class="status status--premium">+ co-parent</span>'
          : u.caseId
            ? '<span class="status status--free">solo</span>'
            : "";
    li.innerHTML = `
      <div><strong>${name}</strong> ${tierBadge(u)} ${connHint}</div>
      <div class="meta">${u.email || u.phone || u.uid}</div>
    `;
    li.addEventListener("click", () => loadUserDetail(u.uid));
    ul.appendChild(li);
  });
  userListEl.appendChild(ul);
}

async function searchUsers() {
  const query = $("#search").value.trim();
  if (!query) {
    setStatus("Enter a name, email, phone, or UID to search.", true);
    return;
  }
  if (!backendOk && !(await checkBackend())) {
    setStatus("Cannot reach Firebase admin functions.", true);
    return;
  }
  setStatus("Searching…");
  try {
    const data = await callAdmin("adminSearchUsers", { query, limit: 30 });
    renderUserList(data.users || [], `Search results for “${query}”`);
    setStatus(`Found ${(data.users || []).length} user(s).`);
  } catch (err) {
    setStatus(err.message || "Search failed.", true);
  }
}

async function loadRecentUsers() {
  if (!backendOk && !(await checkBackend())) {
    setStatus("Cannot reach Firebase admin functions.", true);
    return;
  }
  setStatus("Loading recent users…");
  try {
    const data = await callAdmin("adminListRecentUsers", { limit: 50 });
    renderUserList(data.users || [], "Recently updated accounts");
    setStatus(`Loaded ${(data.users || []).length} recent user(s).`);
  } catch (err) {
    setStatus(err.message || "Could not load users.", true);
  }
}

async function loadDashboardStats() {
  if (!statsBar) return;
  try {
    const data = await callAdmin("adminGetDashboardStats");
    statsBar.innerHTML = `
      <div class="stat"><span class="stat__val">${data.totalUsers ?? "—"}</span><span class="stat__lbl">Total users</span></div>
      <div class="stat"><span class="stat__val">${data.parentUsers ?? "—"}</span><span class="stat__lbl">Parents</span></div>
      <div class="stat"><span class="stat__val">${data.attorneyUsers ?? "—"}</span><span class="stat__lbl">Attorneys</span></div>
      <div class="stat"><span class="stat__val">${data.premiumUsers ?? "—"}</span><span class="stat__lbl">Premium</span></div>
    `;
  } catch {
    statsBar.innerHTML = `<p class="meta" style="margin:0;padding:12px 20px;">Dashboard stats unavailable — functions may need deploy.</p>`;
  }
}

function memberName(m) {
  return m.displayName || [m.firstName, m.lastName].filter(Boolean).join(" ") || m.uid;
}

function premiumSourceLabel(u) {
  const src = u.premiumSource || "—";
  if (src === "admin") {
    return `${src} <span class="meta">(no store charge — Firestore grant only)</span>`;
  }
  if (src === "revenuecat") {
    return `${src} <span class="meta">(App Store / Play billing)</span>`;
  }
  return src;
}

function connectionRow(m, badgeClass) {
  const contact = m.phone || m.email || m.uid;
  return `<li class="conn-row">
    <button type="button" class="conn-link" data-load-uid="${m.uid}">
      <strong>${memberName(m)}</strong>
      <span class="status ${badgeClass}">${m.role || "parent"}</span>
    </button>
    <div class="meta">${contact}</div>
    <div class="meta">UID: ${m.uid}</div>
  </li>`;
}

function renderDetail(payload) {
  const u = payload.user;
  const a = payload.auth || {};
  const claims = a.customClaims || {};
  const conn = payload.connections || {};
  const coParents = conn.coParents || [];
  const attorneys = conn.attorneys || [];
  const pendingInvites = conn.pendingInvites || [];
  const attorneyClientCases = conn.attorneyClientCases || [];
  const linkedCases = conn.linkedCases || [];
  const resolvedCaseIds = u.resolvedCaseIds || (u.caseId ? [u.caseId] : []);
  const smsPhone = u.phone || a.phoneNumber || "";
  selectedUid = u.uid;
  document.querySelectorAll(".user-list li").forEach((li) => {
    li.classList.toggle("is-active", li.dataset.uid === selectedUid);
  });

  const isAdmin = claims.admin === true;

  detailEl.innerHTML = `
    <div class="card">
      <h2>${[u.firstName, u.lastName].filter(Boolean).join(" ") || "User"} ${tierBadge(u)}</h2>
      <dl class="kv">
        <dt>UID</dt><dd>${u.uid}</dd>
        <dt>Email</dt><dd>${u.email || a.email || "—"}</dd>
        <dt>Phone</dt><dd>${u.phone || a.phoneNumber || "—"}</dd>
        <dt>Role</dt><dd>${u.role || "parent"}</dd>
        <dt>Tier</dt><dd>${u.subscriptionTier || "free"}</dd>
        <dt>Access</dt><dd>${u.accessLevel || "free"}</dd>
        <dt>Status</dt><dd>${u.subscriptionStatus || "—"}</dd>
        <dt>Premium source</dt><dd>${premiumSourceLabel(u)}</dd>
        <dt>Signup trial used</dt><dd>${u.freeTrialUsed ? '<span class="status status--free">Yes — intro month consumed</span>' : '<span class="status status--premium">No — trial still available</span>'}</dd>
        <dt>Expires</dt><dd>${formatTs(u.premiumExpiresAt)}</dd>
        ${u.adminGrantNote ? `<dt>Admin note</dt><dd>${u.adminGrantNote}</dd>` : ""}
        <dt>Admin claim</dt><dd>${isAdmin ? "Yes" : "No"}</dd>
        <dt>Case ID</dt><dd>${u.caseId || "—"}</dd>
        <dt>All case IDs</dt><dd>${resolvedCaseIds.length ? resolvedCaseIds.join(", ") : "—"}</dd>
        <dt>Co-parent linked</dt><dd>${coParents.length ? `Yes (${coParents.length})` : "No"}</dd>
        <dt>Attorney linked</dt><dd>${attorneys.length ? `Yes (${attorneys.length})` : "No"}</dd>
        <dt>Onboarding</dt><dd>${u.onboardingStep || "—"}</dd>
        <dt>Auth disabled</dt><dd>${a.disabled ? "Yes" : "No"}</dd>
        <dt>Last sign-in</dt><dd>${a.lastSignInTime || "—"}</dd>
      </dl>
    </div>

    <div class="card">
      <h2>Connections</h2>
      <p class="meta" style="margin-top:0">Who this account is linked with. Click a name to open that user.</p>

      ${
        linkedCases.length
          ? `<h3 class="conn-heading">Linked cases</h3>
             <ul class="conn-list">
               ${linkedCases
                 .map(
                   (c) =>
                     `<li class="conn-row">
                        <strong>${c.caseId}</strong>
                        <div class="meta">Co-parents: ${c.coParentCount ?? 0} · Attorneys: ${c.attorneyCount ?? 0}</div>
                      </li>`
                 )
                 .join("")}
             </ul>`
          : resolvedCaseIds.length
            ? `<p class="meta conn-empty">Case IDs on file but no members resolved yet.</p>`
            : ""
      }

      <h3 class="conn-heading">Co-parent</h3>
      ${
        coParents.length
          ? `<ul class="conn-list">${coParents.map((m) => connectionRow(m, "status--premium")).join("")}</ul>`
          : `<p class="meta conn-empty">${u.caseId ? "No co-parent connected (solo case)." : "No case on file."}</p>`
      }

      <h3 class="conn-heading">Attorney</h3>
      ${
        attorneys.length
          ? `<ul class="conn-list">${attorneys.map((m) => connectionRow(m, "status--attorney")).join("")}</ul>`
          : `<p class="meta conn-empty">No attorney linked to this case.</p>`
      }

      ${
        pendingInvites.length
          ? `<h3 class="conn-heading">Pending invites</h3>
             <ul class="conn-list pending-list">
               ${pendingInvites
                 .map(
                   (inv) =>
                     `<li class="conn-row">
                        <strong>${inv.type}</strong> · ${inv.role || "coparent"}
                        <div class="meta">${inv.toPhone || inv.recipientPhone || inv.toEmail || inv.id}</div>
                        <div class="meta">Status: ${inv.status} · Expires: ${formatTs(inv.expiresAt)}</div>
                      </li>`
                 )
                 .join("")}
             </ul>`
          : ""
      }

      ${
        attorneyClientCases.length
          ? `<h3 class="conn-heading">Attorney client cases</h3>
             <ul class="conn-list">
               ${attorneyClientCases
                 .map(
                   (c) =>
                     `<li class="conn-row">
                        <strong>Case ${c.caseId}</strong>
                        <div class="meta">Clients: ${
                          (c.clients || [])
                            .map((cl) => memberName(cl))
                            .join(", ") || "—"
                        }</div>
                      </li>`
                 )
                 .join("")}
             </ul>`
          : ""
      }
    </div>

    <div class="card">
      <h2>Send SMS</h2>
      <p class="meta" style="margin-top:0">
        One-way text from ParentLedger support. Uses the phone on this account
        ${smsPhone ? `(<strong>${smsPhone}</strong>)` : "(no phone on file — add one in profile or Auth)"}.
      </p>
      <label for="sms-body">Message</label>
      <textarea id="sms-body" rows="3" maxlength="320" placeholder="Hi — this is ParentLedger support…"></textarea>
      <div class="btn-row">
        <button class="btn btn--primary" data-action="send_sms" type="button" ${smsPhone ? "" : "disabled"}>Send SMS</button>
      </div>
    </div>

    <div class="card">
      <h2>Subscription actions</h2>
      <p class="meta" style="margin-top:0">
        <strong>Admin grants never charge the customer.</strong> Lifetime and free-month buttons only update Firestore —
        no App Store or Play subscription is created. If they already have an active store subscription, that billing
        is separate (check Premium source).
      </p>
      <p class="meta">
        Store refunds (Apple / Google) are processed in App Store Connect or Play Console.
        Use these to comp access or record refunds in the audit log.
      </p>
      <label for="action-note">Admin note (optional)</label>
      <textarea id="action-note" placeholder="Reason for grant, revoke, or refund record"></textarea>
      <div class="btn-row">
        <button class="btn btn--ok" data-action="grant_lifetime">Grant lifetime</button>
        <button class="btn btn--ok" data-action="grant_month">Free month</button>
        <button class="btn btn--ok" data-action="grant_attorney">Attorney Pro</button>
        <button class="btn btn--danger" data-action="revoke">Revoke premium</button>
      </div>
      <div class="btn-row">
        <button class="btn btn--ghost" data-action="refund_record">Record refund + comp month</button>
        <button class="btn btn--danger" data-action="disable">Disable account</button>
        <button class="btn btn--ghost" data-action="enable">Re-enable account</button>
      </div>
      <label for="expiry-date" style="margin-top:14px">Custom premium expiry</label>
      <input id="expiry-date" type="datetime-local" />
      <button class="btn btn--ghost" data-action="set_expiry" type="button">Set expiry date</button>
    </div>

    <div class="card">
      <h2>Co-parent connection</h2>
      <p class="meta" style="margin-top:0">
        Link this parent with another parent account on a shared case.
        Primary = selected user above; co-parent joins their case.
      </p>
      <label for="coparent-uid">Co-parent UID to connect</label>
      <input id="coparent-uid" type="text" placeholder="Other parent's Firebase UID" />
      <div class="btn-row">
        <button class="btn btn--ok" data-action="connect_coparent">Connect co-parents</button>
      </div>
      ${
        coParents.length
          ? `<p class="meta" style="margin:12px 0 8px">Connected co-parent(s):</p>
             <ul class="user-list" style="margin-bottom:12px">
               ${coParents
                 .map(
                   (m) =>
                     `<li><strong>${memberName(m)}</strong><div class="meta">${m.uid}</div></li>`
                 )
                 .join("")}
             </ul>
             <label for="disconnect-uid">Disconnect co-parent UID</label>
             <input id="disconnect-uid" type="text" value="${coParents[0]?.uid || ""}" />
             <button class="btn btn--danger" data-action="disconnect_coparent" type="button">Disconnect co-parent</button>`
          : ""
      }
    </div>

    <div class="card">
      <h2>Superadmin</h2>
      <p class="meta" style="margin-top:0">Full account control — use carefully. All actions are audit-logged.</p>
      <div class="btn-row">
        <button class="btn btn--ok" data-action="grant_admin" ${isAdmin ? "disabled" : ""}>Grant admin access</button>
        <button class="btn btn--danger" data-action="revoke_admin" ${isAdmin ? "" : "disabled"}>Revoke admin access</button>
      </div>
      <label for="profile-first">First name</label>
      <input id="profile-first" type="text" value="${u.firstName || ""}" />
      <label for="profile-last">Last name</label>
      <input id="profile-last" type="text" value="${u.lastName || ""}" />
      <label for="profile-email">Email</label>
      <input id="profile-email" type="email" value="${u.email || a.email || ""}" />
      <label for="profile-role">Role</label>
      <select id="profile-role">
        <option value="parent" ${u.role === "parent" ? "selected" : ""}>Parent</option>
        <option value="attorney" ${u.role === "attorney" ? "selected" : ""}>Attorney</option>
      </select>
      <button class="btn btn--ghost" data-action="update_profile" type="button">Save profile</button>
      <div class="btn-row" style="margin-top:16px">
        <button class="btn btn--danger" data-action="delete_user">Permanently delete account</button>
      </div>
    </div>
  `;

  detailEl.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => runAction(btn.dataset.action));
  });

  detailEl.querySelectorAll("[data-load-uid]").forEach((btn) => {
    btn.addEventListener("click", () => loadUserDetail(btn.dataset.loadUid));
  });
}

async function loadUserDetail(uid) {
  setStatus("Loading user…");
  try {
    const data = await callAdmin("adminGetUser", { uid });
    renderDetail(data);
    setStatus("");
  } catch (err) {
    setStatus(err.message || "Failed to load user.", true);
  }
}

async function runAction(action) {
  if (!selectedUid) return;
  const note = $("#action-note")?.value?.trim() || "";
  setStatus("Applying…");
  try {
    switch (action) {
      case "send_sms": {
        const message = $("#sms-body")?.value?.trim();
        if (!message) {
          setStatus("Enter an SMS message first.", true);
          return;
        }
        if (!confirm(`Send this SMS to the selected user?\n\n${message}`)) return;
        const result = await callAdmin("adminSendSms", { uid: selectedUid, message });
        setStatus(`SMS sent to ${result.toPhone || "user"}.`);
        if ($("#sms-body")) $("#sms-body").value = "";
        return;
      }
      case "grant_lifetime":
        await callAdmin("adminGrantLifetime", { uid: selectedUid, note });
        break;
      case "grant_month":
        await callAdmin("adminGrantFreeMonth", { uid: selectedUid, note });
        break;
      case "grant_attorney":
        await callAdmin("adminGrantAttorneyPro", { uid: selectedUid, note });
        break;
      case "revoke":
        if (!confirm("Revoke premium access for this user?")) return;
        await callAdmin("adminRevokePremium", { uid: selectedUid, note });
        break;
      case "refund_record":
        await callAdmin("adminRecordRefund", {
          uid: selectedUid,
          note,
          store: "manual",
          grantComp: true,
        });
        break;
      case "disable":
        if (!confirm("Disable this account? User cannot sign in until re-enabled.")) return;
        await callAdmin("adminSetAccountDisabled", { uid: selectedUid, disabled: true, note });
        break;
      case "enable":
        await callAdmin("adminSetAccountDisabled", { uid: selectedUid, disabled: false, note });
        break;
      case "set_expiry": {
        const raw = $("#expiry-date")?.value;
        if (!raw) {
          setStatus("Pick an expiry date first.", true);
          return;
        }
        await callAdmin("adminSetPremiumExpiry", {
          uid: selectedUid,
          note,
          expiresAt: new Date(raw).toISOString(),
        });
        break;
      }
      case "grant_admin":
        if (!confirm("Grant admin panel access to this user?")) return;
        await callAdmin("adminSetAdminClaim", { uid: selectedUid, grant: true, note });
        break;
      case "revoke_admin":
        if (!confirm("Revoke admin access for this user?")) return;
        await callAdmin("adminSetAdminClaim", { uid: selectedUid, grant: false, note });
        break;
      case "update_profile":
        await callAdmin("adminUpdateUserProfile", {
          uid: selectedUid,
          note,
          firstName: $("#profile-first")?.value?.trim(),
          lastName: $("#profile-last")?.value?.trim(),
          email: $("#profile-email")?.value?.trim(),
          role: $("#profile-role")?.value,
        });
        break;
      case "connect_coparent": {
        const coParentUid = $("#coparent-uid")?.value?.trim();
        if (!coParentUid) {
          setStatus("Enter the co-parent's UID.", true);
          return;
        }
        if (!confirm(`Connect ${coParentUid} to ${selectedUid}'s case?`)) return;
        await callAdmin("adminConnectCoParents", {
          primaryUid: selectedUid,
          coParentUid,
          note,
        });
        break;
      }
      case "disconnect_coparent": {
        const coParentUid = $("#disconnect-uid")?.value?.trim();
        const detail = await callAdmin("adminGetUser", { uid: selectedUid });
        const caseId = detail.user?.caseId;
        if (!coParentUid || !caseId) {
          setStatus("Co-parent UID and case ID are required.", true);
          return;
        }
        if (!confirm(`Disconnect ${coParentUid} from case ${caseId}?`)) return;
        await callAdmin("adminDisconnectCoParents", {
          caseId,
          coParentUid,
          note,
        });
        break;
      }
      case "delete_user":
        if (!confirm("PERMANENTLY delete this account? This cannot be undone.")) return;
        if (!confirm("Last chance — delete all data and auth for this user?")) return;
        await callAdmin("adminDeleteUser", { uid: selectedUid, note });
        selectedUid = null;
        detailEl.innerHTML = `<div class="card"><h2>Account deleted</h2><p class="meta" style="margin:0">User removed. Load another account from the list.</p></div>`;
        await loadRecentUsers();
        await loadDashboardStats();
        setStatus("Account permanently deleted.");
        return;
      default:
        break;
    }
    if (selectedUid) await loadUserDetail(selectedUid);
    await loadDashboardStats();
    setStatus("Action completed.");
  } catch (err) {
    setStatus(err.message || "Action failed.", true);
  }
}

async function loadAuditLog() {
  try {
    const data = await callAdmin("adminListAuditLog", { limit: 50 });
    const rows = (data.entries || [])
      .map(
        (e) => `<tr>
          <td>${formatTs(e.createdAt)}</td>
          <td>${e.action || ""}</td>
          <td>${e.targetUid || "—"}</td>
          <td>${e.adminUid || ""}</td>
        </tr>`
      )
      .join("");
    auditEl.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>When</th><th>Action</th><th>Target</th><th>Admin</th></tr></thead>
        <tbody>${rows || "<tr><td colspan='4'>No entries yet.</td></tr>"}</tbody>
      </table>`;
  } catch (err) {
    auditEl.innerHTML = `<p class="meta">${err.message || "Could not load audit log."}</p>`;
  }
}

async function loadAdminTeam() {
  try {
    const data = await callAdmin("adminListAdminTeam");
    const inviteRows = (data.invites || [])
      .map((inv) => {
        const canRevoke = inv.status === "pending";
        return `<tr>
          <td>${inv.email || "—"}</td>
          <td>${inv.status || "—"}</td>
          <td>${formatTs(inv.createdAt)}</td>
          <td>${formatTs(inv.expiresAt)}</td>
          <td>${inv.acceptedByUid || "—"}</td>
          <td>${canRevoke ? `<button class="btn btn--ghost btn-revoke-invite" data-token="${inv.id || inv.token}">Revoke</button>` : "—"}</td>
        </tr>`;
      })
      .join("");
    adminInvitesEl.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>Email</th><th>Status</th><th>Sent</th><th>Expires</th><th>Accepted by</th><th></th></tr></thead>
        <tbody>${inviteRows || "<tr><td colspan='6'>No invites yet.</td></tr>"}</tbody>
      </table>`;
    adminInvitesEl.querySelectorAll(".btn-revoke-invite").forEach((btn) => {
      btn.addEventListener("click", () => revokeAdminInvite(btn.dataset.token));
    });

    const adminRows = (data.admins || [])
      .map(
        (a) => `<tr>
          <td>${[a.firstName, a.lastName].filter(Boolean).join(" ") || "—"}</td>
          <td>${a.email || "—"}</td>
          <td>${a.phone || "—"}</td>
          <td class="meta">${a.uid}</td>
        </tr>`
      )
      .join("");
    adminTeamEl.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>UID</th></tr></thead>
        <tbody>${adminRows || "<tr><td colspan='4'>No admins flagged yet.</td></tr>"}</tbody>
      </table>`;
  } catch (err) {
    adminInvitesEl.innerHTML = `<p class="meta">${err.message || "Could not load team."}</p>`;
  }
}

async function sendAdminInvite() {
  const email = $("#invite-email")?.value?.trim();
  const note = $("#invite-note")?.value?.trim() || "";
  if (!email) {
    setStatus("Enter an email address.", true);
    return;
  }
  setStatus("Sending invite…");
  try {
    await callAdmin("adminInviteAdmin", { email, note });
    if ($("#invite-email")) $("#invite-email").value = "";
    if ($("#invite-note")) $("#invite-note").value = "";
    await loadAdminTeam();
    setStatus(`Invite sent to ${email}.`);
  } catch (err) {
    setStatus(err.message || "Could not send invite.", true);
  }
}

async function revokeAdminInvite(token) {
  if (!token || !confirm("Revoke this admin invite?")) return;
  setStatus("Revoking invite…");
  try {
    await callAdmin("adminRevokeAdminInvite", { token });
    await loadAdminTeam();
    setStatus("Invite revoked.");
  } catch (err) {
    setStatus(err.message || "Could not revoke invite.", true);
  }
}

async function acceptAdminInvite() {
  const token = pendingAdminInviteToken;
  const email = $("#invite-confirm-email")?.value?.trim();
  if (!token || !email) {
    setStatus("Invite token or email missing.", true);
    return;
  }
  setStatus("Activating admin access…");
  try {
    await callAdmin("adminAcceptAdminInvite", { token, email });
    await auth.currentUser?.getIdToken(true);
    persistInviteToken(null);
    pendingAdminInviteToken = null;
    setStatus("Admin access granted. Loading panel…");
    await onAuthChanged(auth.currentUser);
  } catch (err) {
    setStatus(err.message || "Could not accept invite.", true);
  }
}

async function loadRefunds() {
  try {
    const data = await callAdmin("adminListRefunds", { limit: 50 });
    const rows = (data.refunds || [])
      .map(
        (r) => `<tr>
          <td>${formatTs(r.createdAt)}</td>
          <td>${r.targetUid || "—"}</td>
          <td>${r.store || "—"}</td>
          <td>${r.amount || "—"}</td>
          <td>${r.grantComp ? "Yes" : "No"}</td>
          <td>${r.note || ""}</td>
        </tr>`
      )
      .join("");
    refundsEl.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>When</th><th>User</th><th>Store</th><th>Amount</th><th>Comp</th><th>Note</th></tr></thead>
        <tbody>${rows || "<tr><td colspan='6'>No refund records yet.</td></tr>"}</tbody>
      </table>`;
  } catch (err) {
    refundsEl.innerHTML = `<p class="meta">${err.message || "Could not load refunds."}</p>`;
  }
}

function switchTab(tab) {
  document.querySelectorAll(".admin-tab").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === tab);
  });
  document.querySelectorAll(".admin-tab-panel").forEach((panel) => {
    panel.classList.add("hidden");
  });
  const panel = document.getElementById(`tab-${tab}`);
  if (panel) panel.classList.remove("hidden");
  if (tab === "audit") loadAuditLog();
  if (tab === "refunds") loadRefunds();
  if (tab === "team") loadAdminTeam();
}

async function onAuthChanged(user) {
  if (!user) {
    showLoginView();
    setConnectionBadge(false, "signed out");
    return;
  }

  const token = await user.getIdTokenResult(true);
  if (token.claims.admin !== true) {
    if (pendingAdminInviteToken) {
      showInviteAcceptView();
      setStatus("");
      return;
    }
    await auth.signOut();
    setStatus("This account is not authorized for admin access.", true);
    showLoginView();
    return;
  }

  inviteAcceptView?.classList.add("hidden");
  loginView.classList.add("hidden");
  appView.classList.remove("hidden");
  persistInviteToken(null);
  $("#admin-user-label").textContent = user.phoneNumber || user.email || user.uid;

  const connected = await checkBackend();
  if (!connected) {
    setStatus("Signed in, but admin Cloud Functions are not responding. Deploy functions and refresh.", true);
  } else {
    setStatus("");
    await Promise.all([loadDashboardStats(), loadRecentUsers(), loadAuditLog()]);
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const urlToken = getPendingInviteTokenFromUrl();
  if (urlToken) {
    persistInviteToken(urlToken);
    await loadInvitePreview(urlToken);
  }

  $("#send-code")?.addEventListener("click", sendPhoneCode);
  $("#verify-code")?.addEventListener("click", verifyPhoneCode);
  $("#search-btn")?.addEventListener("click", searchUsers);
  $("#recent-btn")?.addEventListener("click", loadRecentUsers);
  $("#search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") searchUsers();
  });
  $("#sign-out")?.addEventListener("click", signOut);
  $("#refresh-audit")?.addEventListener("click", loadAuditLog);
  $("#refresh-refunds")?.addEventListener("click", loadRefunds);
  $("#send-admin-invite")?.addEventListener("click", sendAdminInvite);
  $("#refresh-team")?.addEventListener("click", loadAdminTeam);
  $("#accept-admin-invite")?.addEventListener("click", acceptAdminInvite);

  document.querySelectorAll(".admin-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  auth.onAuthStateChanged(onAuthChanged);
});
