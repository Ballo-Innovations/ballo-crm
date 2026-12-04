import { expect, test } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// E9-10: the Messages page. Open a conversation from the list (its unread reply is read), filter,
// send a WhatsApp from the composer (refused without a title), start a new message from the
// picker. Sending answers Queued when mock-integrations is up and Failed (with Retry) when it is
// not; both are what a rep should see. Each run adds its own account and removes it.
const TAG = `e2e-ms-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.engagementEvent.deleteMany({ where: { accountId: { in: ids } } });
  await db.contact.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

async function setup(prefix: string) {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  const contact = await db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Mwila",
      lastName: `Banda${prefix.slice(-4)}`,
      phone: "+260971000222",
      email: `${prefix.toLowerCase()}@kafue.test`,
    },
  });
  const emailOnly = await db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Inonge",
      lastName: `Mwale${prefix.slice(-4)}`,
      email: `${prefix.toLowerCase()}-i@kafue.test`,
    },
  });
  await db.engagementEvent.create({
    data: {
      accountId: account.id,
      contactId: contact.id,
      type: "WHATSAPP",
      title: "WhatsApp reply",
      body: "Can we move the survey to Friday?",
      occurredAt: new Date(),
      meta: { direction: "IN", channel: "whatsapp", unread: true },
    },
  });
  return { account, contact, emailOnly };
}

/** The single-contact picker now sits behind the compose flow's "Add a contact" link. */
async function openPicker(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "New message" }).first().click();
  const flow = page.getByRole("dialog", { name: "New message" });
  await flow.getByLabel("Message").fill("Hello");
  await flow.getByRole("button", { name: "Next: audience" }).click();
  await flow.getByRole("button", { name: "Next: recipients" }).click();
  await flow.getByRole("button", { name: "Not on file? Add a contact" }).click();
}

test("compose first: write, choose the audience, pick recipients, send to several", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}d`;
  const { contact, emailOnly } = await setup(prefix);

  await signIn(page);
  await page.goto("/messages");
  await page.getByRole("button", { name: "New message" }).first().click();
  const flow = page.getByRole("dialog", { name: "New message" });

  // Step 1: the message. Empty is refused.
  await flow.getByRole("button", { name: "Next: audience" }).click();
  await expect(flow.getByText("Write a message first.")).toBeVisible();
  await flow.getByLabel("Message").fill("Our offices close at noon on Friday.");
  await flow.getByRole("button", { name: "Next: audience" }).click();

  // Step 2: the audience.
  await expect(flow.getByRole("radio", { name: /Contacts/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await flow.getByRole("button", { name: "Next: recipients" }).click();

  // Step 3: who. The email-only contact cannot get an SMS.
  await flow.getByPlaceholder("Search a name or account").fill(prefix);
  const list = flow.getByRole("list", { name: "Recipients" });
  await expect(list.getByText(`${contact.firstName} ${contact.lastName}`)).toBeVisible({
    timeout: 15_000,
  });
  await expect(list.getByText("No phone for SMS")).toBeVisible();
  await expect(
    list.getByRole("checkbox", {
      name: new RegExp(`${emailOnly.firstName} ${emailOnly.lastName}`),
    }),
  ).toBeDisabled();
  await flow.getByRole("checkbox", { name: /Select all who can get SMS \(1\)/ }).check();
  await flow.getByRole("button", { name: "Send SMS to 1 person" }).click();

  // One contact: straight to the conversation, the message on it.
  await expect(page).toHaveURL(new RegExp(`c=${contact.id}`), { timeout: 15_000 });
  const thread = page.getByRole("log", {
    name: `Messages with ${contact.firstName} ${contact.lastName}`,
  });
  await expect(
    thread.locator('[data-direction="out"]').filter({ hasText: "close at noon" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("opens a conversation, filters, and sends a WhatsApp from the composer", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}a`;
  const { contact } = await setup(prefix);
  const name = `${contact.firstName} ${contact.lastName}`;

  await signIn(page);
  await page.goto("/messages");
  await expect(page.getByRole("heading", { level: 1, name: "Messages" })).toBeVisible();

  // Search finds the conversation; it is unread until opened.
  await page.getByPlaceholder("Search name or account").fill(prefix);
  const row = page.locator(`[data-conversation="${contact.id}"]`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText("Can we move the survey to Friday?");
  await expect(row).toContainText("Unread");

  // The channel filter: SMS hides it, WhatsApp shows it.
  await page.getByRole("button", { name: "SMS", exact: true }).click();
  await expect(page.getByText("No conversations match")).toBeVisible();
  await page.getByRole("button", { name: "WhatsApp", exact: true }).click();
  await expect(row).toBeVisible();

  // Clear search resets every filter, even while the search debounce is still pending.
  await page.getByPlaceholder("Search name or account").fill(`${prefix}-nobody`);
  await expect(page.getByText("No conversations match")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page).toHaveURL(/\/messages$/, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "All", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByPlaceholder("Search name or account").fill(prefix);
  await expect(row).toBeVisible({ timeout: 15_000 });

  await row.click();
  await expect(page).toHaveURL(new RegExp(`c=${contact.id}`));
  const thread = page.getByRole("log", { name: `Messages with ${name}` });
  await expect(thread).toContainText("Can we move the survey to Friday?");
  await expect(row).not.toContainText("Unread", { timeout: 15_000 });

  // The composer starts on WhatsApp (the last channel used) and refuses a send without a title.
  const composer = page.getByRole("form", { name: `Message ${name}` });
  await expect(composer.getByRole("radio", { name: "WhatsApp" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await composer.getByLabel("Message").fill("Friday at 10 works. See you then.");
  await composer.getByRole("button", { name: "Send WhatsApp" }).click();
  await expect(composer.getByText("Add a title.")).toBeVisible();
  await expect(composer.getByLabel("Title")).toHaveAttribute("aria-invalid", "true");

  await composer.getByLabel("Title").fill("Site survey");
  await composer.getByLabel("Message").press("ControlOrMeta+Enter");
  const sent = thread.locator('[data-direction="out"]').filter({ hasText: "Friday at 10 works" });
  await expect(sent).toBeVisible({ timeout: 15_000 });
  await expect(sent).toContainText("Site survey");
  await expect(sent).toContainText(/Queued|Sent|Failed/);
  if (await sent.getByText("Failed").isVisible()) {
    await expect(sent.getByRole("button", { name: "Retry" })).toBeVisible();
  }
  await expect(composer.getByLabel("Message")).toHaveValue("");

  // The account panel: below 1280px it is behind the Info button.
  if ((page.viewportSize()?.width ?? 0) < 1280) {
    await page.getByRole("button", { name: "Account details" }).click();
  }
  const panel = page.getByRole("complementary", { name: "Account" });
  await expect(panel.getByRole("heading", { name: `${prefix} Kafue Foods` })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Open account" })).toHaveAttribute(
    "href",
    /\/accounts\?open=/,
  );
  await expectNoHorizontalScroll(page);
});

test("New message opens the picker; an email-only contact gets Email with the others off", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}b`;
  const { emailOnly } = await setup(prefix);
  const name = `${emailOnly.firstName} ${emailOnly.lastName}`;

  await signIn(page);
  await page.goto("/messages");
  await openPicker(page);
  const picker = page.getByRole("dialog", { name: "New message" });
  await picker.getByPlaceholder("Search a contact or account").fill(emailOnly.lastName);
  await picker.getByRole("button", { name: new RegExp(name) }).click();
  await expect(picker).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`c=${emailOnly.id}`));

  const composer = page.getByRole("form", { name: `Message ${name}` });
  await expect(composer.getByRole("radio", { name: "Email" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(composer.getByRole("radio", { name: "SMS" })).toBeDisabled();
  await expect(composer.getByText("No phone on file: SMS and WhatsApp are off.")).toBeVisible();
  await expect(composer.getByLabel("Message")).toBeFocused();

  // Empty send is refused with the field named.
  await composer.getByRole("button", { name: "Send Email" }).click();
  await expect(composer.getByText("Add a subject and write a message first.")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("the picker lists matching leads, and adds a new contact to message straight away", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}c`;
  const { account } = await setup(prefix);
  const suffix = prefix.slice(-4);
  const lead = await db.lead.create({
    data: {
      company: `${prefix} Leadco`,
      contactName: `Kabwe Lead${suffix}`,
      phone: "+260955000444",
    },
  });

  await signIn(page);
  await page.goto("/messages");
  await openPicker(page);
  const picker = page.getByRole("dialog", { name: "New message" });
  await picker.getByPlaceholder("Search a contact or account").fill(`Lead${suffix}`);
  const leads = picker.getByRole("list", { name: "Leads" });
  await expect(
    leads.getByRole("link", { name: new RegExp(`Kabwe Lead${suffix}`) }),
  ).toHaveAttribute("href", `/leads?open=${lead.id}`);

  // Picking the lead starts a contact from it: name, phone and company search filled in.
  await leads.getByRole("button", { name: new RegExp(`Message Kabwe Lead${suffix}`) }).click();
  const fromLead = page.getByRole("dialog", { name: "Add a contact" });
  await expect(fromLead.getByLabel("First name")).toHaveValue("Kabwe");
  await expect(fromLead.getByLabel("Phone")).toHaveValue("+260955000444");
  await expect(fromLead.getByPlaceholder("Search an account")).toHaveValue(`${prefix} Leadco`);
  await fromLead.getByRole("button", { name: "Back" }).click();

  // Someone not on file: add them here, then the conversation opens ready to type.
  await picker.getByPlaceholder("Search a contact or account").fill(`Natasha New${suffix}`);
  await expect(picker.getByText(`No contacts match "Natasha New${suffix}".`)).toBeVisible();
  await picker.getByRole("button", { name: "Add a contact" }).click();
  const add = page.getByRole("dialog", { name: "Add a contact" });
  await expect(add.getByLabel("First name")).toHaveValue("Natasha");
  await expect(add.getByLabel("Last name")).toHaveValue(`New${suffix}`);
  await add.getByRole("button", { name: "Add and message" }).click();
  await expect(add.getByText("Pick an account.")).toBeVisible();
  await expect(
    add.getByText("Add a phone or an email, so there is a way to message them."),
  ).toBeVisible();
  // The error is described by, not part of, the field's name.
  await expect(
    add.getByRole("textbox", { name: "Phone", exact: true }),
  ).toHaveAccessibleDescription("Add a phone or an email, so there is a way to message them.");
  await expect(add.getByRole("textbox", { name: "Email", exact: true })).toBeVisible();
  await add.getByPlaceholder("Search an account").fill(prefix);
  await add.getByRole("button", { name: account.name }).click();
  await add.getByLabel("Phone").fill("97 555 0101");
  await add.getByRole("button", { name: "Add and message" }).click();

  await expect(page).toHaveURL(/c=/, { timeout: 15_000 });
  const composer = page.getByRole("form", { name: `Message Natasha New${suffix}` });
  await expect(composer.getByRole("radio", { name: "WhatsApp" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(composer.getByRole("radio", { name: "Email" })).toBeDisabled();
  await expect(composer.getByLabel("Message")).toBeFocused();
  const saved = await db.contact.findFirstOrThrow({
    where: { accountId: account.id, lastName: `New${suffix}` },
  });
  expect(saved.phone).toBe("+260975550101");
  await expectNoHorizontalScroll(page);
});
