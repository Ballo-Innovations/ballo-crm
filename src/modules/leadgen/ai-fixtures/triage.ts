// Triage (E13-28): inbound messages in English, Bemba, Nyanja and mixed, with the label a person
// gave each and Brutus's recorded reply. Three replies are wrong in a way the checker refuses
// (a label outside the set, a quote not in the message, no quote), so the rules decide those.

import type { ClassificationExample } from "./types";

const reply = (label: string, quote: string) => ({ label, quote });

export const TRIAGE_EXAMPLES: ClassificationExample[] = [
  {
    id: "tr-01",
    lang: "en",
    text: "Good morning, we need a quotation for 50 Mbps fibre to our new office in Ndola.",
    expected: "SALES",
    reply: reply("SALES", "we need a quotation for 50 Mbps fibre"),
  },
  {
    id: "tr-02",
    lang: "en",
    text: "Hi, how much is a dedicated internet line for a school of 600 pupils?",
    expected: "SALES",
    reply: reply("SALES", "how much is a dedicated internet line"),
  },
  {
    id: "tr-03",
    lang: "en",
    text: "Our link has been down since 6am and the router shows a red light. Please assist.",
    expected: "SUPPORT",
    reply: reply("SUPPORT", "Our link has been down since 6am"),
  },
  {
    id: "tr-04",
    lang: "en",
    text: "Complaint: we were charged twice, this is a billing error on account KFF-221.",
    expected: "SUPPORT",
    // Wrong: a label that is not one of the five. Refused; the rules decide.
    reply: reply("BILLING", "this is a billing error"),
  },
  {
    id: "tr-05",
    lang: "en",
    text: "Dear Sir, we are suppliers of UPS batteries and solar inverters and would like to introduce our company.",
    expected: "SUPPLIER",
    reply: reply("SUPPLIER", "we are suppliers of UPS batteries"),
  },
  {
    id: "tr-06",
    lang: "en",
    text: "We offer cleaning services for offices. Please find our catalogue for vendor registration.",
    expected: "SUPPLIER",
    reply: reply("SUPPLIER", "We offer cleaning services for offices"),
  },
  {
    id: "tr-07",
    lang: "en",
    text: "Please find attached my CV for any vacancy in your IT department.",
    expected: "JOB_SEEKER",
    reply: reply("JOB_SEEKER", "my CV for any vacancy"),
  },
  {
    id: "tr-08",
    lang: "en",
    text: "I am a graduate trainee looking for an internship or industrial attachment.",
    expected: "JOB_SEEKER",
    reply: reply("JOB_SEEKER", "looking for an internship"),
  },
  {
    id: "tr-09",
    lang: "en",
    text: "Congratulations! You have won K50,000 in our lottery. Click here to claim your prize.",
    expected: "SPAM",
    reply: reply("SPAM", "You have won K50,000 in our lottery"),
  },
  {
    id: "tr-10",
    lang: "en",
    text: "Double your money with bitcoin trading, guaranteed returns every week.",
    expected: "SPAM",
    reply: reply("SPAM", "Double your money with bitcoin trading"),
  },
  {
    id: "tr-11",
    lang: "bem",
    text: "Mwashibukeni, tulefwaya internet ku ofesi yesu ku Kitwe. Ni shinga pa mweshi?",
    expected: "SALES",
    reply: reply("SALES", "tulefwaya internet ku ofesi yesu"),
  },
  {
    id: "tr-12",
    lang: "bem",
    text: "Internet yesu tailebomba ukufuma mailo, natulefwaya ubwafwilisho.",
    expected: "SUPPORT",
    // Wrong: the quote is a translation, not the message's words. Refused; the rules decide.
    reply: reply("SUPPORT", "our internet is not working since yesterday"),
  },
  {
    id: "tr-13",
    lang: "bem",
    text: "Ndefwaya incito, nalipwisha amasambililo ya IT. Natuma CV yandi.",
    expected: "JOB_SEEKER",
    reply: reply("JOB_SEEKER", "Ndefwaya incito"),
  },
  {
    id: "tr-14",
    lang: "bem",
    text: "Mwapela K10,000! Tumineni ama details yenu pa link iyi.",
    expected: "SPAM",
    reply: reply("SPAM", "Mwapela K10,000!"),
  },
  {
    id: "tr-15",
    lang: "bem",
    text: "Mutengo wa fibre ni shinga? Tulefwaya ukwingisha ku ma ofesi yatatu.",
    expected: "SALES",
    reply: reply("SALES", "Mutengo wa fibre ni shinga?"),
  },
  {
    id: "tr-16",
    lang: "nya",
    text: "Moni, tikufuna intaneti ya ku ofesi ku Chipata. Mtengo wake ndi zingati?",
    expected: "SALES",
    reply: reply("SALES", "tikufuna intaneti ya ku ofesi"),
  },
  {
    id: "tr-17",
    lang: "nya",
    text: "Intaneti yathu sikugwira ntchito kuyambira dzulo, chonde tithandizeni.",
    expected: "SUPPORT",
    reply: reply("SUPPORT", "Intaneti yathu sikugwira ntchito"),
  },
  {
    id: "tr-18",
    lang: "nya",
    text: "Ndikufuna ntchito iliyonse, ndine wophunzira wa IT.",
    expected: "JOB_SEEKER",
    reply: reply("JOB_SEEKER", "Ndikufuna ntchito iliyonse"),
  },
  {
    id: "tr-19",
    lang: "nya",
    text: "Mwawina mphoto ya K5,000! Dinani apa kuti mulandire.",
    expected: "SPAM",
    reply: reply("SPAM", "Mwawina mphoto ya K5,000!"),
  },
  {
    id: "tr-20",
    lang: "nya",
    text: "Rauta yaonongeka ndipo tili ndi vuto la intaneti.",
    expected: "SUPPORT",
    // Wrong: no quote at all. Refused; the rules decide.
    reply: { label: "SUPPORT" },
  },
  {
    id: "tr-21",
    lang: "mixed",
    text: "Hello, ndefwaya quotation ya 20 Mbps for our clinic in Kasama.",
    expected: "SALES",
    reply: reply("SALES", "ndefwaya quotation ya 20 Mbps"),
  },
  {
    id: "tr-22",
    lang: "mixed",
    text: "Boss, internet yathu is not working again, vuto lalikulu.",
    expected: "SUPPORT",
    reply: reply("SUPPORT", "internet yathu is not working again"),
  },
  {
    id: "tr-23",
    lang: "mixed",
    text: "Mukwai, I am looking for employment, ndefwaya incito iliyonse.",
    expected: "JOB_SEEKER",
    reply: reply("JOB_SEEKER", "I am looking for employment"),
  },
  {
    id: "tr-24",
    lang: "en",
    text: "We would like to offer our printer toner at discounted rates. Price list attached.",
    expected: "SUPPLIER",
    reply: reply("SUPPLIER", "We would like to offer our printer toner"),
  },
  {
    id: "tr-25",
    lang: "en",
    text: "Can you install a WiFi network at our lodge in Livingstone? Please send pricing.",
    expected: "SALES",
    reply: reply("SALES", "Can you install a WiFi network at our lodge"),
  },
  {
    id: "tr-26",
    lang: "en",
    text: "Ticket number 4471: still no internet at the Mansa branch since Monday.",
    expected: "SUPPORT",
    reply: reply("SUPPORT", "still no internet at the Mansa branch"),
  },
];
