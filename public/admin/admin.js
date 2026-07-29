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
const attorneyListEl = $("#attorney-list");
const aiopsStatsEl = $("#aiops-stats");
const aiopsBreakdownEl = $("#aiops-breakdown");
const aiopsRecentEl = $("#aiops-recent");
const aiopsPricingEl = $("#aiops-pricing");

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
  const tier = String(user.subscriptionTier || "free").toLowerCase();
  if (role === "attorney" || tier === "attorney_pro" || user.accessLevel === "attorney") {
    return '<span class="status status--attorney">Counsel Pro</span>';
  }
  if (
    user.isPremium ||
    tier === "pro" ||
    tier === "parent_pro" ||
    user.accessLevel === "lifetime" ||
    user.accessLevel === "subscription"
  ) {
    return '<span class="status status--premium">ParentLedger Pro</span>';
  }
  return '<span class="status status--free">Free</span>';
}

function productTierLabel(user) {
  const role = String(user.role || "parent").toLowerCase();
  const tier = String(user.subscriptionTier || "free").toLowerCase();
  if (role === "attorney" || tier === "attorney_pro") {
    return "Counsel Pro (complimentary)";
  }
  if (tier === "pro" || tier === "parent_pro") {
    if (user.accessLevel === "lifetime") return "ParentLedger Pro · lifetime";
    return "ParentLedger Pro";
  }
  return tier || "free";
}

function entitlementFlagsHtml(flags) {
  if (!flags || typeof flags !== "object") return "—";
  const entries = Object.entries(flags).filter(([, v]) => typeof v === "boolean");
  if (!entries.length) return "—";
  return entries
    .map(
      ([k, v]) =>
        `<span class="status ${v ? "status--premium" : "status--free"}" style="margin:2px">${k}: ${v ? "on" : "off"}</span>`
    )
    .join(" ");
}

function verificationBadge(status) {
  const s = String(status || "notSubmitted");
  const cls =
    s === "approved"
      ? "status--premium"
      : s === "pending"
        ? "status--attorney"
        : s === "suspended" || s === "rejected"
          ? "status--danger"
          : "status--free";
  return `<span class="status ${cls}">${s}</span>`;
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

/** Firebase Auth requires an email identifier; usernames map privately to this pattern. */
function usernameToAuthEmail(username) {
  const value = (username || "").trim().toLowerCase();
  if (!value || value.includes("@") || !/^[a-z0-9._-]{3,32}$/.test(value)) return "";
  return `${value}@admin.parentledger.local`;
}

function usernameAuthErrorMessage(err) {
  const code = err?.code || "";
  if (code.includes("user-not-found") || code.includes("wrong-password") || code.includes("invalid-credential")) {
    return "Invalid username or password.";
  }
  if (code.includes("too-many-requests")) {
    return "Too many sign-in attempts. Try again later.";
  }
  if (code.includes("user-disabled")) {
    return "This admin account is disabled.";
  }
  if (code.includes("operation-not-allowed")) {
    return "Username/password sign-in is not enabled for this project.";
  }
  return err?.message || "Sign-in failed.";
}

async function signInWithUsernamePassword(event) {
  if (event) event.preventDefault();
  const username = ($("#admin-username")?.value || "").trim();
  const password = $("#admin-password")?.value || "";
  const authEmail = usernameToAuthEmail(username);
  if (!authEmail || !password) {
    setStatus("Enter your username and password.", true);
    return;
  }
  setStatus("Signing in…");
  try {
    await auth.signInWithEmailAndPassword(authEmail, password);
    setStatus("");
  } catch (err) {
    setStatus(usernameAuthErrorMessage(err), true);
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
      <div class="stat"><span class="stat__val">${data.pendingAttorneyVerifications ?? "—"}</span><span class="stat__lbl">Pending verify</span></div>
      <div class="stat"><span class="stat__val">${data.parentProUsers ?? data.premiumUsers ?? "—"}</span><span class="stat__lbl">ParentLedger Pro</span></div>
      <div class="stat"><span class="stat__val">${data.counselProUsers ?? "—"}</span><span class="stat__lbl">Counsel Pro</span></div>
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
  const attorneyClientInvitations = conn.attorneyClientInvitations || [];
  const linkedCases = conn.linkedCases || [];
  const resolvedCaseIds = u.resolvedCaseIds || (u.caseId ? [u.caseId] : []);
  const smsPhone = u.phone || a.phoneNumber || "";
  const isAttorney = String(u.role || "").toLowerCase() === "attorney";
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
        <dt>Product</dt><dd>${productTierLabel(u)}</dd>
        <dt>Tier (raw)</dt><dd>${u.subscriptionTier || "free"}</dd>
        <dt>Access</dt><dd>${u.accessLevel || "free"}</dd>
        <dt>Status</dt><dd>${u.subscriptionStatus || "—"}</dd>
        <dt>Premium source</dt><dd>${isAttorney ? "n/a (Counsel Pro is complimentary — no RevenueCat)" : premiumSourceLabel(u)}</dd>
        <dt>Entitlements</dt><dd>${entitlementFlagsHtml(u.entitlementFlags)}</dd>
        <dt>Signup trial used</dt><dd>${
          isAttorney
            ? "—"
            : u.freeTrialUsed
              ? '<span class="status status--free">Yes — intro month consumed</span>'
              : '<span class="status status--premium">No — trial still available</span>'
        }</dd>
        <dt>Expires</dt><dd>${isAttorney ? "—" : formatTs(u.premiumExpiresAt)}</dd>
        ${u.rcLastEventType ? `<dt>Last RC event</dt><dd>${u.rcLastEventType}</dd>` : ""}
        ${u.adminGrantNote ? `<dt>Admin note</dt><dd>${u.adminGrantNote}</dd>` : ""}
        <dt>Admin claim</dt><dd>${isAdmin ? "Yes" : "No"}</dd>
        <dt>Case ID</dt><dd>${u.caseId || "—"}</dd>
        <dt>All case IDs</dt><dd>${resolvedCaseIds.length ? resolvedCaseIds.join(", ") : "—"}</dd>
        <dt>Co-parent linked</dt><dd>${coParents.length ? `Yes (${coParents.length})` : "No"}</dd>
        <dt>Attorney linked</dt><dd>${attorneys.length ? `Yes (${attorneys.length})` : "No"}</dd>
        <dt>Onboarding</dt><dd>${u.onboardingStep || "—"}</dd>
        <dt>Phone push tokens</dt><dd>${
          u.fcmTokenCount != null
            ? `${u.fcmTokenCount} device(s)${u.fcmPlatform ? ` · ${u.fcmPlatform}` : ""}`
            : "—"
        }</dd>
        <dt>Push token updated</dt><dd>${formatTs(u.fcmTokenUpdatedAt)}</dd>
        <dt>Auth disabled</dt><dd>${a.disabled ? "Yes" : "No"}</dd>
        <dt>Last sign-in</dt><dd>${a.lastSignInTime || "—"}</dd>
        ${
          isAttorney
            ? `<dt>Verification</dt><dd>${verificationBadge(u.verificationStatus || "notSubmitted")}</dd>
               <dt>Account status</dt><dd>${u.accountStatus || "active"}</dd>
               <dt>Firm</dt><dd>${u.firmName || "—"}</dd>
               <dt>Organization ID</dt><dd>${u.organizationId || "—"}</dd>
               <dt>Bar # / state</dt><dd>${u.barNumber || "—"} / ${u.barState || "—"}</dd>`
            : ""
        }
      </dl>
    </div>

    ${
      isAttorney
        ? `<div class="card">
      <h2>Attorney verification</h2>
      <p class="meta" style="margin-top:0">
        Manual administrator review — not automatic. Approving marks counsel verified for the portal.
      </p>
      <dl class="kv">
        <dt>Status</dt><dd>${verificationBadge(u.verificationStatus || "notSubmitted")}</dd>
        <dt>Full name</dt><dd>${u.fullName || [u.firstName, u.lastName].filter(Boolean).join(" ") || "—"}</dd>
        <dt>Firm</dt><dd>${u.firmName || "—"}</dd>
        <dt>Work email</dt><dd>${u.workEmail || u.email || "—"}</dd>
        <dt>Work phone</dt><dd>${u.workPhone || u.phone || "—"}</dd>
        <dt>Office</dt><dd>${u.officeAddress || "—"}</dd>
        <dt>Bar number</dt><dd>${u.barNumber || "—"}</dd>
        <dt>Bar state</dt><dd>${u.barState || "—"}</dd>
        <dt>Bar status</dt><dd>${u.barStatus || "—"}</dd>
        <dt>Submitted</dt><dd>${formatTs(u.verificationSubmittedAt)}</dd>
        <dt>Reviewed</dt><dd>${formatTs(u.verificationReviewedAt)}</dd>
        <dt>Reviewer</dt><dd>${u.verificationReviewedBy || "—"}</dd>
        ${u.verificationNotes ? `<dt>Notes</dt><dd>${u.verificationNotes}</dd>` : ""}
      </dl>
      <label for="verify-note">Review note</label>
      <textarea id="verify-note" placeholder="Reason for approve / reject / suspend"></textarea>
      <div class="btn-row">
        <button class="btn btn--ok" data-action="verify_approve" type="button">Approve</button>
        <button class="btn btn--ghost" data-action="verify_reject" type="button">Reject</button>
        <button class="btn btn--danger" data-action="verify_suspend" type="button">Suspend</button>
      </div>
    </div>`
        : ""
    }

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
                        <div class="btn-row" style="margin-top:8px">
                          <button class="btn btn--danger" type="button"
                            data-action="revoke_invite"
                            data-invite-id="${inv.id}"
                            data-invite-type="${inv.type || ""}">Revoke invite</button>
                        </div>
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
                        <div class="meta">Status: ${c.accessStatus || c.status || "active"} · Clients: ${
                          (c.clients || [])
                            .map((cl) => memberName(cl))
                            .join(", ") || "—"
                        }</div>
                        <div class="btn-row" style="margin-top:8px">
                          <button class="btn btn--danger" type="button"
                            data-action="unlink_attorney_case"
                            data-case-id="${c.caseId}">Revoke access</button>
                          ${(c.clients || [])
                            .map(
                              (cl) =>
                                `<button class="btn btn--ghost" type="button" data-load-uid="${cl.uid}">Open ${memberName(cl)}</button>`
                            )
                            .join("")}
                        </div>
                      </li>`
                 )
                 .join("")}
             </ul>`
          : ""
      }

      ${
        attorneyClientInvitations.length
          ? `<h3 class="conn-heading">Client invitations</h3>
             <ul class="conn-list">
               ${attorneyClientInvitations
                 .map(
                   (inv) =>
                     `<li class="conn-row">
                        <strong>${inv.intendedClientEmail || inv.intendedClientPhone || inv.invitationId}</strong>
                        <div class="meta">${inv.accessStatus || "—"} · Case: ${inv.familyId || "—"} · ${formatTs(inv.createdAt)}</div>
                        ${
                          inv.accessStatus === "pendingClientApproval"
                            ? `<div class="btn-row" style="margin-top:8px">
                                <button class="btn btn--danger" type="button"
                                  data-action="cancel_attorney_invite"
                                  data-invitation-id="${inv.invitationId}">Cancel invitation</button>
                              </div>`
                            : ""
                        }
                      </li>`
                 )
                 .join("")}
             </ul>`
          : ""
      }
    </div>

    <div class="card">
      <h2>Phone notifications (iOS / Android)</h2>
      <p class="meta" style="margin-top:0">
        Devices register FCM tokens when the ParentLedger app is open and notification permission is allowed.
        Sends a real push to registered phones — use to verify APNs / FCM wiring.
      </p>
      <div class="btn-row">
        <button class="btn btn--ghost" data-action="push_status" type="button">Refresh push status</button>
        <button class="btn btn--primary" data-action="push_test" type="button">Send test push</button>
        <button class="btn btn--danger" data-action="clear_fcm" type="button">Clear FCM tokens</button>
      </div>
      <div id="push-status-box" class="meta" style="margin-top:10px"></div>
    </div>

    <div class="card">
      <h2>Stripe Connect (reimbursements)</h2>
      <p class="meta" style="margin-top:0">Payee payment account used for co-parent reimbursement payouts.</p>
      <div class="btn-row">
        <button class="btn btn--ghost" data-action="payment_account" type="button">Load payment account</button>
      </div>
      <div id="payment-account-box" class="meta" style="margin-top:10px"></div>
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
      <h2>Upgrade actions</h2>
      <p class="meta" style="margin-top:0">
        <strong>Admin grants never charge the customer.</strong>
        ParentLedger Pro comps update Firestore only (no App Store / Play charge).
        Counsel Pro is always complimentary — attorneys never pay via RevenueCat.
        Stripe is for reimbursement payments, not subscriptions.
      </p>
      <label for="action-note">Admin note (optional)</label>
      <textarea id="action-note" placeholder="Reason for grant, revoke, or refund record"></textarea>
      ${
        isAttorney
          ? `<div class="btn-row">
        <button class="btn btn--ok" data-action="grant_attorney">Ensure Counsel Pro</button>
        <button class="btn btn--ok" data-action="grant_attorney_firm">Ensure Counsel Pro + firm workspace</button>
        <button class="btn btn--danger" data-action="revoke_counsel">Revoke Counsel → parent free</button>
      </div>
      <p class="meta">Parent Pro lifetime / free-month / revoke are hidden for counsel accounts.</p>`
          : `<div class="btn-row">
        <button class="btn btn--ok" data-action="grant_lifetime">Grant ParentLedger Pro lifetime</button>
        <button class="btn btn--ok" data-action="grant_month">Grant ParentLedger Pro free month</button>
        <button class="btn btn--danger" data-action="revoke">Revoke ParentLedger Pro</button>
      </div>
      <div class="btn-row">
        <button class="btn btn--ok" data-action="grant_attorney">Convert → Counsel Pro</button>
        <button class="btn btn--ghost" data-action="reset_trial">Reset signup trial</button>
        <button class="btn btn--ghost" data-action="refund_record">Record refund + comp month</button>
      </div>
      <label for="expiry-date" style="margin-top:14px">Custom ParentLedger Pro expiry</label>
      <input id="expiry-date" type="datetime-local" />
      <button class="btn btn--ghost" data-action="set_expiry" type="button">Set expiry date</button>`
      }
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn--danger" data-action="disable">Disable account</button>
        <button class="btn btn--ghost" data-action="enable">Re-enable account</button>
      </div>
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
    btn.addEventListener("click", () =>
      runAction(btn.dataset.action, {
        caseId: btn.dataset.caseId || "",
        inviteId: btn.dataset.inviteId || "",
        inviteType: btn.dataset.inviteType || "",
        invitationId: btn.dataset.invitationId || "",
      })
    );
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

async function runAction(action, extra = {}) {
  if (!selectedUid) return;
  const note =
    $("#verify-note")?.value?.trim() ||
    $("#action-note")?.value?.trim() ||
    "";
  setStatus("Applying…");
  try {
    switch (action) {
      case "verify_approve":
      case "verify_reject":
      case "verify_suspend": {
        const decision =
          action === "verify_approve"
            ? "approved"
            : action === "verify_reject"
              ? "rejected"
              : "suspended";
        if (
          decision !== "approved" &&
          !confirm(`Mark this attorney verification as ${decision}?`)
        ) {
          setStatus("");
          return;
        }
        await callAdmin("reviewAttorneyVerification", {
          attorneyUserId: selectedUid,
          decision,
          notes: note,
        });
        break;
      }
      case "unlink_attorney_case": {
        const caseId = extra.caseId || "";
        if (!caseId) {
          setStatus("Missing case ID.", true);
          return;
        }
        if (
          !confirm(
            `Revoke attorney access to case ${caseId}? This takes effect immediately.`
          )
        ) {
          setStatus("");
          return;
        }
        await callAdmin("adminUnlinkAttorneyFromCase", {
          attorneyUid: selectedUid,
          caseId,
          note,
        });
        break;
      }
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
      case "push_status": {
        const status = await callAdmin("adminGetPushStatus", { uid: selectedUid });
        const box = $("#push-status-box");
        if (box) {
          box.innerHTML = `Tokens: <strong>${status.tokenCount ?? 0}</strong>
            ${status.fcmPlatform ? ` · platform ${status.fcmPlatform}` : ""}
            ${status.tokenPreviews?.length ? `<br/>${status.tokenPreviews.join(", ")}` : ""}
            <br/>Updated: ${formatTs(status.fcmTokenUpdatedAt)}`;
        }
        setStatus(
          status.tokenCount
            ? `Push ready (${status.tokenCount} token${status.tokenCount === 1 ? "" : "s"}).`
            : "No device tokens — user must open the mobile app and allow notifications."
        );
        return;
      }
      case "push_test": {
        if (!confirm("Send a test phone notification to this user's registered devices?")) return;
        const result = await callAdmin("adminSendTestPush", {
          uid: selectedUid,
          title: "ParentLedger Admin",
          body: "Test notification — your phone alerts are working.",
        });
        setStatus(result.message || "Test push sent.");
        return;
      }
      case "clear_fcm": {
        if (
          !confirm(
            "Clear all FCM device tokens for this user? They will stop receiving phone pushes until they reopen the app."
          )
        ) {
          return;
        }
        await callAdmin("adminClearFcmTokens", { uid: selectedUid });
        setStatus("FCM tokens cleared.");
        break;
      }
      case "payment_account": {
        const pay = await callAdmin("adminGetPaymentAccount", { uid: selectedUid });
        const box = $("#payment-account-box");
        if (box) {
          if (!pay.exists) {
            box.textContent = "No Stripe Connect payment account on file.";
          } else {
            const a = pay.account || {};
            box.innerHTML = `Status: <strong>${a.status || "—"}</strong>
              · provider ${a.provider || "stripe"}
              <br/>Account: ${a.providerAccountId || "—"}
              <br/>Charges: ${a.chargesEnabled ?? "—"} · Payouts: ${a.payoutsEnabled ?? "—"}
              · Details submitted: ${a.detailsSubmitted ?? "—"}
              <br/>Updated: ${formatTs(a.updatedAt)}`;
          }
        }
        setStatus(pay.exists ? "Payment account loaded." : "No payment account.");
        return;
      }
      case "revoke_invite": {
        const inviteId = extra.inviteId || "";
        if (!inviteId) {
          setStatus("Missing invite id.", true);
          return;
        }
        if (!confirm(`Revoke pending invite ${inviteId}?`)) return;
        await callAdmin("adminRevokeCoparentInvite", { inviteId });
        setStatus("Invite revoked.");
        break;
      }
      case "cancel_attorney_invite": {
        const invitationId = extra.invitationId || "";
        if (!invitationId) {
          setStatus("Missing invitation id.", true);
          return;
        }
        if (!confirm(`Cancel attorney client invitation ${invitationId}?`)) return;
        await callAdmin("adminCancelAttorneyClientInvitation", { invitationId });
        setStatus("Attorney client invitation canceled.");
        break;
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
      case "grant_attorney_firm": {
        const firmName = prompt("Firm display name (optional)", "") || "";
        await callAdmin("adminGrantAttorneyPro", {
          uid: selectedUid,
          note,
          provisionFirm: true,
          firmName: firmName.trim() || undefined,
        });
        break;
      }
      case "revoke":
        if (!confirm("Revoke ParentLedger Pro access for this parent?")) return;
        await callAdmin("adminRevokePremium", { uid: selectedUid, note });
        break;
      case "revoke_counsel":
        if (
          !confirm(
            "Revoke Counsel Pro and convert this attorney to a free parent account? Linked matters are not auto-removed."
          )
        ) {
          return;
        }
        await callAdmin("adminRevokeCounsel", { uid: selectedUid, note });
        break;
      case "reset_trial":
        if (!confirm("Reset signup trial so this parent can receive the intro month again?")) return;
        await callAdmin("adminResetFreeTrial", { uid: selectedUid, note });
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

function renderAttorneyList(attorneys, label) {
  if (!attorneyListEl) return;
  attorneyListEl.innerHTML = "";
  if (!attorneys.length) {
    attorneyListEl.innerHTML = `<p class="meta">${label || "No attorneys found."}</p>`;
    return;
  }
  if (label) {
    const hint = document.createElement("p");
    hint.className = "meta";
    hint.textContent = label;
    attorneyListEl.appendChild(hint);
  }
  const ul = document.createElement("ul");
  ul.className = "user-list";
  attorneys.forEach((u) => {
    const li = document.createElement("li");
    li.dataset.uid = u.uid;
    const name =
      u.fullName ||
      [u.firstName, u.lastName].filter(Boolean).join(" ") ||
      "Unnamed counsel";
    li.innerHTML = `
      <div><strong>${name}</strong> ${verificationBadge(u.verificationStatus || "notSubmitted")}</div>
      <div class="meta">${u.firmName || u.email || u.phone || u.uid}</div>
      <div class="meta">Bar: ${u.barNumber || "—"} (${u.barState || "—"})</div>
    `;
    li.addEventListener("click", () => {
      switchTab("users");
      loadUserDetail(u.uid);
      if ($("#link-attorney-uid")) $("#link-attorney-uid").value = u.uid;
      if ($("#unlink-attorney-uid")) $("#unlink-attorney-uid").value = u.uid;
    });
    ul.appendChild(li);
  });
  attorneyListEl.appendChild(ul);
}

async function loadPendingAttorneyVerifications() {
  setStatus("Loading pending attorney verifications…");
  try {
    const data = await callAdmin("adminListPendingAttorneyVerifications", {
      limit: 50,
    });
    renderAttorneyList(
      data.attorneys || [],
      `Pending verification (${(data.attorneys || []).length})`
    );
    setStatus(`Loaded ${(data.attorneys || []).length} pending attorney(s).`);
  } catch (err) {
    setStatus(err.message || "Could not load pending verifications.", true);
  }
}

async function loadAttorneys(verificationStatus) {
  setStatus("Loading attorneys…");
  try {
    const data = await callAdmin("adminListAttorneys", {
      limit: 50,
      verificationStatus: verificationStatus || undefined,
    });
    const label = verificationStatus
      ? `Attorneys · ${verificationStatus}`
      : "All attorneys";
    renderAttorneyList(data.attorneys || [], label);
    setStatus(`Loaded ${(data.attorneys || []).length} attorney(s).`);
  } catch (err) {
    setStatus(err.message || "Could not load attorneys.", true);
  }
}

async function adminLinkAttorney() {
  const attorneyUid = $("#link-attorney-uid")?.value?.trim();
  const parentUid = $("#link-parent-uid")?.value?.trim();
  const caseId = $("#link-case-id")?.value?.trim();
  const note = $("#link-attorney-note")?.value?.trim();
  if (!attorneyUid) {
    setStatus("Attorney UID is required.", true);
    return;
  }
  if (!parentUid && !caseId) {
    setStatus("Provide a parent UID or case ID.", true);
    return;
  }
  if (
    !confirm(
      "Link this attorney to the case? Confirm both parties agreed (support assist)."
    )
  ) {
    return;
  }
  setStatus("Linking attorney…");
  try {
    const result = await callAdmin("adminLinkAttorneyToCase", {
      attorneyUid,
      parentUid: parentUid || undefined,
      caseId: caseId || undefined,
      note,
    });
    setStatus(
      `Linked attorney to case ${result.caseId}. Access is active.`
    );
    if ($("#unlink-case-id")) $("#unlink-case-id").value = result.caseId || "";
    await loadUserDetail(attorneyUid);
    switchTab("users");
  } catch (err) {
    setStatus(err.message || "Link failed.", true);
  }
}

async function adminUnlinkAttorney() {
  const attorneyUid = $("#unlink-attorney-uid")?.value?.trim();
  const caseId = $("#unlink-case-id")?.value?.trim();
  const note = $("#unlink-attorney-note")?.value?.trim();
  if (!attorneyUid || !caseId) {
    setStatus("Attorney UID and case ID are required.", true);
    return;
  }
  if (!confirm(`Revoke attorney ${attorneyUid} from case ${caseId}?`)) return;
  setStatus("Revoking access…");
  try {
    await callAdmin("adminUnlinkAttorneyFromCase", {
      attorneyUid,
      caseId,
      note,
    });
    setStatus("Attorney access revoked.");
    await loadUserDetail(attorneyUid);
    switchTab("users");
  } catch (err) {
    setStatus(err.message || "Unlink failed.", true);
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
  if (tab === "attorneys") loadPendingAttorneyVerifications();
  if (tab === "aiops") loadAiOps();
  if (tab === "flags") loadFeatureFlags();
  if (tab === "support") loadSupportInbox();
}

const FEATURE_FLAG_KEYS = [
  "financial_expenses_enabled",
  "mge_ai_receipts_enabled",
  "mge_ai_message_rewrite_enabled",
  "payments_sandbox_enabled",
  "payments_production_enabled",
  "dispute_center_enabled",
  "financial_reports_enabled",
  "mge_ai_global_assistant_enabled",
  "mge_ai_exact_search_enabled",
  "mge_ai_semantic_search_enabled",
  "mge_ai_timeline_builder_enabled",
  "mge_ai_report_builder_enabled",
  "mge_ai_attorney_workspace_enabled",
  "attorney_command_center",
  "attorney_what_changed",
  "attorney_evidence_search",
  "attorney_unified_timeline",
  "attorney_exhibit_builder",
  "court_package_v2",
  "reimbursement_rules",
  "receipt_validation_v2",
  "partial_approval",
  "partial_payments",
  "payment_timeline",
  "reimbursement_dashboard",
  "batch_receipt_payments_v1",
  "ryno_batch_payment_assistant_v1",
  "ryno_global_entry",
  "ryno_quick_actions",
  "ryno_contextual_help",
  "ryno_history",
  "parent_action_center",
  "dashboard_v2",
  "ux_polish_v2",
  "orderAwareMessageReviewEnabled",
  "protectedMessageViewEnabled",
  "receiptLineItemLedgerEnabled",
  "attorneyCaseIntelligenceEnabled",
  "chronologicalExhibitBuilderEnabled",
  "attorneyAnalyticsEnabled",
  "jointDecisionLogEnabled",
  "depositionPreparationEnabled",
  "legalIntegrationHubEnabled",
  "clioIntegrationEnabled",
  "myCaseIntegrationEnabled",
  "smokeballIntegrationEnabled",
  "evidenceIntegrityEnabled",
  "signedCheckpointsEnabled",
  "financialReviewEnabled",
  "interestScenariosEnabled",
  "evidenceAuthenticationEnabled",
  "custodianCertificationWorkflowEnabled",
  "jurisdictionalRulesCenterEnabled",
  "recordedParentingActivityEnabled",
  "criticalSafetyAlertsEnabled",
  "externalSafetyAlertsEnabled",
  "redactionEnabled",
  "teamSharedExhibitsEnabled",
  "teamExhibitVersioningEnabled",
  "teamExhibitLockingEnabled",
  "teamExhibitActivityLogEnabled",
  "attorneyAnalyticsDashboardEnabled",
  "attorneyTimelineAnalyticsEnabled",
  "attorneyEvidenceGraphEnabled",
  "attorneyConflictDetectionEnabled",
  "attorneyMissingEvidenceEnabled",
  "attorneyAiExhibitOrganizationEnabled",
  "attorneyAiChronologyEnabled",
  "attorneyDecisionLogEnabled",
  "attorneyStrategyWorkspaceEnabled",
  "attorneyCaseReadinessEnabled",
  "attorneyAnalyticsReportsEnabled",
];

let featureFlagsDraft = {};

async function loadFeatureFlags() {
  const el = $("#feature-flags-editor");
  if (!el) return;
  setStatus("Loading feature flags…");
  try {
    const data = await callAdmin("adminGetFeatureFlags");
    featureFlagsDraft = { ...(data.flags || {}) };
    const keys = Array.from(
      new Set([...FEATURE_FLAG_KEYS, ...Object.keys(featureFlagsDraft)])
    ).filter((k) => k !== "updatedAt" && k !== "updatedBy").sort();
    el.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>Flag</th><th>Enabled</th></tr></thead>
        <tbody>
          ${keys
            .map((k) => {
              const on = featureFlagsDraft[k] === true;
              return `<tr>
                <td><code>${k}</code></td>
                <td><input type="checkbox" data-flag-key="${k}" ${on ? "checked" : ""} /></td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`;
    el.querySelectorAll("[data-flag-key]").forEach((input) => {
      input.addEventListener("change", () => {
        featureFlagsDraft[input.dataset.flagKey] = input.checked;
      });
    });
    setStatus("Feature flags loaded.");
  } catch (err) {
    el.innerHTML = `<p class="meta">${err.message || "Could not load flags."}</p>`;
    setStatus(err.message || "Feature flags failed.", true);
  }
}

async function saveFeatureFlags() {
  setStatus("Saving feature flags…");
  try {
    const flags = {};
    for (const [k, v] of Object.entries(featureFlagsDraft)) {
      if (typeof v === "boolean") flags[k] = v;
    }
    await callAdmin("adminSetFeatureFlags", {
      flags,
      note: $("#flags-note")?.value?.trim() || "",
    });
    setStatus("Feature flags saved.");
    await loadFeatureFlags();
  } catch (err) {
    setStatus(err.message || "Could not save flags.", true);
  }
}

function moneyFromMicros(micros) {
  if (micros == null || micros === "") return "—";
  const n = Number(micros);
  if (!Number.isFinite(n)) return "—";
  return `$${(n / 1_000_000).toFixed(4)} (est.)`;
}

async function loadAiOps() {
  if (!aiopsStatsEl) return;
  setStatus("Loading AI ops…");
  try {
    const days = Number($("#aiops-days")?.value || 7);
    const data = await callAdmin("adminGetAiOpsStats", { days });
    const t = data.totals || {};
    aiopsStatsEl.innerHTML = `
      <div class="stats-bar" style="margin:0;border:none;padding:0">
        <div class="stat"><span class="stat__val">${t.requestCount ?? 0}</span><span class="stat__lbl">Requests</span></div>
        <div class="stat"><span class="stat__val">${t.successRate != null ? Math.round(t.successRate * 100) + "%" : "—"}</span><span class="stat__lbl">Success</span></div>
        <div class="stat"><span class="stat__val">${t.failureRate != null ? Math.round(t.failureRate * 100) + "%" : "—"}</span><span class="stat__lbl">Failure</span></div>
        <div class="stat"><span class="stat__val">${t.avgLatencyMs ?? "—"}</span><span class="stat__lbl">Avg latency ms</span></div>
        <div class="stat"><span class="stat__val">${t.fallbackCount ?? 0}</span><span class="stat__lbl">Fallbacks</span></div>
        <div class="stat"><span class="stat__val">${moneyFromMicros(t.estimatedCostMicrosSum)}</span><span class="stat__lbl">Est. cost</span></div>
      </div>
      <p class="meta" style="margin-top:12px">
        Timeouts: ${t.timeoutCount ?? 0} · Rate limits: ${t.rateLimitCount ?? 0} ·
        Safety blocks: ${t.safetyBlockCount ?? 0} ·
        Tokens in/out: ${t.inputTokensSum ?? 0} / ${t.outputTokensSum ?? 0}
      </p>`;

    const feat = data.byFeature || {};
    const prov = data.byProvider || {};
    const errs = data.errorCategories || {};
    aiopsBreakdownEl.innerHTML = `
      <div class="kv-grid">
        <div>
          <h3 class="conn-heading">By feature</h3>
          <ul class="conn-list">${
            Object.keys(feat).length
              ? Object.entries(feat)
                  .map(([k, v]) => `<li class="conn-row"><strong>${k}</strong> · ${v}</li>`)
                  .join("")
              : "<li class='meta'>No data yet.</li>"
          }</ul>
        </div>
        <div>
          <h3 class="conn-heading">By provider (internal)</h3>
          <ul class="conn-list">${
            Object.keys(prov).length
              ? Object.entries(prov)
                  .map(([k, v]) => `<li class="conn-row"><strong>${k}</strong> · ${v}</li>`)
                  .join("")
              : "<li class='meta'>No data yet.</li>"
          }</ul>
        </div>
        <div>
          <h3 class="conn-heading">Error categories</h3>
          <ul class="conn-list">${
            Object.keys(errs).length
              ? Object.entries(errs)
                  .map(([k, v]) => `<li class="conn-row"><strong>${k}</strong> · ${v}</li>`)
                  .join("")
              : "<li class='meta'>None</li>"
          }</ul>
        </div>
      </div>`;

    const rows = (data.recentRequests || [])
      .map(
        (r) => `<tr>
          <td>${formatTs(r.startedAt)}</td>
          <td>${r.featureType || "—"}</td>
          <td>${r.provider || "—"} / ${r.providerModel || "—"}</td>
          <td>${r.requestStatus || "—"}</td>
          <td>${r.latencyMs ?? "—"}</td>
          <td>${r.inputTokenCount ?? "—"} / ${r.outputTokenCount ?? "—"}</td>
          <td>${moneyFromMicros(r.estimatedCostMicros)}</td>
          <td>${r.errorCategory || r.safeErrorCode || "—"}</td>
          <td class="meta">${(r.aiRequestId || "").slice(0, 8)}…</td>
        </tr>`
      )
      .join("");
    aiopsRecentEl.innerHTML = `
      <table class="audit-table">
        <thead><tr>
          <th>When</th><th>Feature</th><th>Provider/Model</th><th>Status</th>
          <th>Latency</th><th>Tokens in/out</th><th>Est. cost</th><th>Error</th><th>ID</th>
        </tr></thead>
        <tbody>${rows || "<tr><td colspan='9'>No AI requests yet.</td></tr>"}</tbody>
      </table>`;
    setStatus(`AI ops loaded (${days} day window).`);
  } catch (err) {
    aiopsStatsEl.innerHTML = `<p class="meta">${err.message || "Could not load AI ops."}</p>`;
    setStatus(err.message || "AI ops failed.", true);
  }
}

async function loadAiPricing() {
  try {
    const data = await callAdmin("adminListAiPricing");
    const rows = (data.configurations || [])
      .map(
        (c) => `<tr>
          <td>${c.provider || ""}</td>
          <td>${c.model || ""}</td>
          <td>${c.inputCostPerMillionTokens ?? "—"}</td>
          <td>${c.outputCostPerMillionTokens ?? "—"}</td>
          <td>${c.cachedInputCostPerMillionTokens ?? "—"}</td>
          <td>${c.currency || "USD"}</td>
          <td>${c.enabled === false ? "off" : "on"}</td>
        </tr>`
      )
      .join("");
    aiopsPricingEl.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>Provider</th><th>Model</th><th>In $/M</th><th>Out $/M</th><th>Cached $/M</th><th>Currency</th><th>Enabled</th></tr></thead>
        <tbody>${rows || "<tr><td colspan='7'>No pricing rows. Seed defaults.</td></tr>"}</tbody>
      </table>`;
  } catch (err) {
    aiopsPricingEl.innerHTML = `<p class="meta">${err.message || "Could not load pricing."}</p>`;
  }
}

async function saveAiPricing() {
  setStatus("Saving pricing…");
  try {
    await callAdmin("adminUpsertAiPricing", {
      provider: $("#price-provider")?.value?.trim(),
      model: $("#price-model")?.value?.trim(),
      inputCostPerMillionTokens: Number($("#price-input")?.value),
      outputCostPerMillionTokens: Number($("#price-output")?.value),
      cachedInputCostPerMillionTokens: Number($("#price-cached")?.value),
      currency: "USD",
      enabled: true,
    });
    setStatus("Pricing saved.");
    await loadAiPricing();
  } catch (err) {
    setStatus(err.message || "Save failed.", true);
  }
}

async function loadSupportInbox() {
  const el = $("#support-list");
  if (!el) return;
  setStatus("Loading support inbox…");
  try {
    const data = await callAdmin("adminListSupportEmails", { limit: 50 });
    const items = data.items || [];
    if (!items.length) {
      el.innerHTML = `<p class="meta">No support submissions yet.</p>`;
      setStatus("Support inbox empty.");
      return;
    }
    el.innerHTML = `
      <table class="audit-table">
        <thead><tr><th>When</th><th>Issue</th><th>Email</th><th>UID</th><th></th></tr></thead>
        <tbody>
          ${items
            .map(
              (r) => `<tr>
                <td>${formatTs(r.timestamp)}</td>
                <td>${r.supportIssue || "—"}</td>
                <td>${r.requesterEmail || "—"}</td>
                <td class="meta">${r.uid || "—"}</td>
                <td>${
                  r.uid
                    ? `<button class="btn btn--ghost" type="button" data-load-uid="${r.uid}">Open user</button>`
                    : ""
                }</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>`;
    el.querySelectorAll("[data-load-uid]").forEach((btn) => {
      btn.addEventListener("click", () => loadUserDetail(btn.dataset.loadUid));
    });
    setStatus(`Loaded ${items.length} support item(s).`);
  } catch (err) {
    el.innerHTML = `<p class="meta">${err.message || "Could not load support inbox."}</p>`;
    setStatus(err.message || "Support inbox failed.", true);
  }
}

async function inspectCase(caseIdOverride) {
  const caseId =
    (caseIdOverride || "").trim() ||
    ($("#case-lookup-id")?.value || "").trim() ||
    ($("#search")?.value || "").trim();
  const body = $("#case-inspector-body");
  if (!caseId) {
    setStatus("Enter a case ID first.", true);
    return;
  }
  if ($("#case-lookup-id")) $("#case-lookup-id").value = caseId;
  setStatus(`Loading case ${caseId}…`);
  try {
    const data = await callAdmin("adminGetCase", { caseId });
    const c = data.case || {};
    const stats = data.stats || {};
    const coParents = data.coParents || [];
    const attorneys = data.attorneys || [];
    if (body) {
      body.innerHTML = `
        <dl class="kv">
          <dt>Case ID</dt><dd>${data.caseId}</dd>
          <dt>Status</dt><dd>${c.status || "—"}</dd>
          <dt>Owner</dt><dd>${c.ownerId || "—"}</dd>
          <dt>Members</dt><dd>${c.memberCount ?? 0}</dd>
          <dt>Expenses</dt><dd>${stats.expenseCount ?? 0}</dd>
          <dt>Messages (general approx)</dt><dd>${stats.messageCountApprox ?? 0}</dd>
          <dt>Deleted</dt><dd>${formatTs(c.deletedAt)}</dd>
        </dl>
        <h3 class="conn-heading">Co-parents</h3>
        <ul class="conn-list">
          ${
            coParents.length
              ? coParents
                  .map(
                    (m) =>
                      `<li class="conn-row"><strong>${memberName(m)}</strong>
                        <div class="meta">${m.uid}</div>
                        <button class="btn btn--ghost" type="button" data-load-uid="${m.uid}">Open</button>
                      </li>`
                  )
                  .join("")
              : `<li class="meta">None</li>`
          }
        </ul>
        <h3 class="conn-heading">Attorneys</h3>
        <ul class="conn-list">
          ${
            attorneys.length
              ? attorneys
                  .map(
                    (m) =>
                      `<li class="conn-row"><strong>${memberName(m)}</strong>
                        <div class="meta">${m.uid}</div>
                        <button class="btn btn--ghost" type="button" data-load-uid="${m.uid}">Open</button>
                      </li>`
                  )
                  .join("")
              : `<li class="meta">None</li>`
          }
        </ul>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn--danger" type="button" id="admin-archive-case">Archive case (soft delete)</button>
        </div>`;
      body.querySelectorAll("[data-load-uid]").forEach((btn) => {
        btn.addEventListener("click", () => loadUserDetail(btn.dataset.loadUid));
      });
      $("#admin-archive-case")?.addEventListener("click", async () => {
        if (
          !confirm(
            `Archive case ${data.caseId}? Members keep history; case is marked archived.`
          )
        ) {
          return;
        }
        const note = prompt("Archive note (optional)", "") || "";
        try {
          await callAdmin("adminSoftDeleteCase", {
            caseId: data.caseId,
            note,
          });
          setStatus("Case archived.");
          await inspectCase(data.caseId);
        } catch (err) {
          setStatus(err.message || "Archive failed.", true);
        }
      });
    }
    switchTab("support");
    setStatus(`Case ${caseId} loaded.`);
  } catch (err) {
    if (body) {
      body.innerHTML = `<p class="meta">${err.message || "Case not found."}</p>`;
    }
    setStatus(err.message || "Case lookup failed.", true);
  }
}

async function loadBillingIssues() {
  setStatus("Loading billing issues…");
  try {
    const data = await callAdmin("adminListBillingIssues", { limit: 40 });
    const items = data.items || [];
    renderUserList(
      items.map((u) => ({
        ...u,
        displayName: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || u.uid,
      })),
      "Billing issues"
    );
    setStatus(`Loaded ${items.length} billing-issue account(s).`);
  } catch (err) {
    setStatus(err.message || "Could not load billing issues.", true);
  }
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
  const usernameLabel =
    token.claims.adminUsername ||
    user.displayName ||
    user.phoneNumber ||
    user.uid;
  $("#admin-user-label").textContent = usernameLabel;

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

  $("#username-login-form")?.addEventListener("submit", signInWithUsernamePassword);
  $("#send-code")?.addEventListener("click", sendPhoneCode);
  $("#verify-code")?.addEventListener("click", verifyPhoneCode);
  $("#search-btn")?.addEventListener("click", searchUsers);
  $("#recent-btn")?.addEventListener("click", loadRecentUsers);
  $("#lookup-case-btn")?.addEventListener("click", () => inspectCase());
  $("#case-lookup-run")?.addEventListener("click", () => inspectCase());
  $("#billing-issues-btn")?.addEventListener("click", () => {
    switchTab("users");
    loadBillingIssues();
  });
  $("#refresh-support")?.addEventListener("click", loadSupportInbox);
  $("#search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") searchUsers();
  });
  $("#sign-out")?.addEventListener("click", signOut);
  $("#refresh-audit")?.addEventListener("click", loadAuditLog);
  $("#refresh-refunds")?.addEventListener("click", loadRefunds);
  $("#send-admin-invite")?.addEventListener("click", sendAdminInvite);
  $("#refresh-team")?.addEventListener("click", loadAdminTeam);
  $("#accept-admin-invite")?.addEventListener("click", acceptAdminInvite);
  $("#load-pending-verifications")?.addEventListener(
    "click",
    loadPendingAttorneyVerifications
  );
  $("#load-all-attorneys")?.addEventListener("click", () => loadAttorneys(""));
  $("#apply-attorney-filter")?.addEventListener("click", () => {
    const status = $("#attorney-verify-filter")?.value || "";
    loadAttorneys(status);
  });
  $("#admin-link-attorney")?.addEventListener("click", adminLinkAttorney);
  $("#admin-unlink-attorney")?.addEventListener("click", adminUnlinkAttorney);
  $("#refresh-aiops")?.addEventListener("click", loadAiOps);
  $("#aiops-days")?.addEventListener("change", loadAiOps);
  $("#load-ai-pricing")?.addEventListener("click", loadAiPricing);
  $("#save-ai-pricing")?.addEventListener("click", saveAiPricing);
  $("#seed-ai-pricing")?.addEventListener("click", async () => {
    try {
      await callAdmin("adminSeedAiPricing");
      setStatus("Default AI pricing seeded.");
      await loadAiPricing();
    } catch (err) {
      setStatus(err.message || "Seed failed.", true);
    }
  });
  $("#start-ai-diagnostic")?.addEventListener("click", async () => {
    const reason = prompt(
      "Reason for diagnostic session (required, audit-logged):",
      ""
    );
    if (!reason || !reason.trim()) {
      setStatus("Diagnostic session canceled — reason required.", true);
      return;
    }
    const hoursRaw = prompt("Hours active (0.25–24)", "1");
    const hours = Number(hoursRaw || 1);
    try {
      const result = await callAdmin("adminStartAiDiagnosticSession", {
        reason: reason.trim(),
        hours,
      });
      setStatus(
        `Diagnostic session started: ${result.sessionId || "ok"} (expires ${formatTs(result.expiresAt)}).`
      );
    } catch (err) {
      setStatus(err.message || "Could not start diagnostic session.", true);
    }
  });

  document.querySelectorAll(".admin-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("#refresh-feature-flags")?.addEventListener("click", () => loadFeatureFlags());
  $("#save-feature-flags")?.addEventListener("click", () => saveFeatureFlags());

  auth.onAuthStateChanged(onAuthChanged);
});
