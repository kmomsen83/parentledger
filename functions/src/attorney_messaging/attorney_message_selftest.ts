/**
 * Selftest — attorney one-way messaging models & link validation logic.
 * Run: npm run test:attorney-messaging
 */

import {
  buildSearchTokens,
  computeUrgentActive,
  isAllowedContentType,
  normalizeCategory,
  normalizePriority,
  normalizeStatus,
  sanitizeAttachment,
  stripHtmlToPlain,
} from "./attorney_message_models";
import { __testables } from "./attorney_message_service";

let failures = 0;
let passes = 0;

function check(name: string, condition: boolean): void {
  if (condition) {
    passes += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}`);
  }
}

console.log("Attorney → client messaging selftest");

console.log("normalize helpers");
check("status draft", normalizeStatus("DRAFT") === "draft");
check("status unknown → draft", normalizeStatus("nope") === "draft");
check("priority urgent", normalizePriority("Urgent") === "urgent");
check("priority unknown → normal", normalizePriority("x") === "normal");
check("category Court Order", normalizeCategory("court order") === "Court Order");
check("category fallback General", normalizeCategory("zzz") === "General");

console.log("html strip + search");
check(
  "strip html",
  stripHtmlToPlain("<p>Hello <b>world</b></p>") === "Hello world"
);
const tokens = buildSearchTokens({
  subject: "Hearing Reminder",
  bodyPlain: "Please bring documents",
  clientName: "Jane Doe",
  category: "Reminder",
  attachmentNames: ["order.pdf"],
});
check("search has hearing", tokens.includes("hearing"));
check("search has order.pdf token", tokens.includes("order.pdf") || tokens.includes("order"));

console.log("attachments");
check("pdf allowed", isAllowedContentType("application/pdf"));
check("docx allowed", isAllowedContentType(
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
));
check("exe blocked", !isAllowedContentType("application/x-msdownload"));
check(
  "sanitize ok",
  sanitizeAttachment({
    name: "a.pdf",
    url: "https://example.com/a.pdf",
    contentType: "application/pdf",
    size: 100,
    storagePath: "attorney_messages/mid/a.pdf",
  }) != null
);
check(
  "sanitize bad path",
  sanitizeAttachment({
    name: "a.pdf",
    url: "https://example.com/a.pdf",
    contentType: "application/pdf",
    size: 100,
    storagePath: "cases/x/a.pdf",
  }) == null
);

console.log("urgent acknowledgment UX");
check(
  "urgent active when unacked",
  computeUrgentActive({ priority: "urgent", urgentAcknowledgedAt: null }) === true
);
check(
  "urgent dismissed after ack",
  computeUrgentActive({
    priority: "urgent",
    urgentAcknowledgedAt: { seconds: 1, nanoseconds: 0 },
  }) === false
);
check(
  "important never urgentActive",
  computeUrgentActive({ priority: "important", urgentAcknowledgedAt: null }) ===
    false
);
check(
  "testable mirrors computeUrgentActive",
  __testables.computeUrgentActive({
    priority: "urgent",
    urgentAcknowledgedAt: null,
  }) === true
);

console.log("link validation");
check(
  "linked client ok",
  __testables.assertLinkedClientLogic({
    attorneyUid: "atty1",
    clientId: "client1",
    linkedClientId: "client1",
    caseMemberIds: ["client1"],
    clientRole: "parent",
  }) === "ok"
);
check(
  "unlinked client rejected",
  __testables.assertLinkedClientLogic({
    attorneyUid: "atty1",
    clientId: "stranger",
    linkedClientId: "client1",
    caseMemberIds: ["client1"],
    clientRole: "parent",
  }) === "reject"
);
check(
  "attorney-as-client rejected",
  __testables.assertLinkedClientLogic({
    attorneyUid: "atty1",
    clientId: "atty2",
    linkedClientId: "",
    caseMemberIds: ["atty2"],
    clientRole: "attorney",
  }) === "reject"
);
check(
  "empty client rejected",
  __testables.assertLinkedClientLogic({
    attorneyUid: "atty1",
    clientId: "",
    linkedClientId: "client1",
    caseMemberIds: ["client1"],
    clientRole: "parent",
  }) === "reject"
);

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
