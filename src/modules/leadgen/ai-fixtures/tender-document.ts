// Tender documents (E13-32): fictional invitations to bid, the values a person read from each,
// and Brutus's recorded reply. Some replies are wrong (an invented value, a currency outside
// the list, a value ten times too big, a reply that is not the extraction shape); the checker
// must drop or refuse exactly those.
// Generated once from a table and then kept as written; edit by hand from here on.

import type { TenderDocument } from "../ai/schemas";
import { f, type ExtractionExample } from "./types";

type Example = ExtractionExample<TenderDocument>;

export const TENDER_DOCUMENT_EXAMPLES: Example[] = [
  {
    id: "td-01",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Lukanga Water Supply and Sanitation Company
Tender No: LWSC/ICT/2026/014
Supply and installation of a fibre wide area network linking six depots.
Estimated budget: K4,800,000.
A bid security of K96,000 must accompany each bid.
Bids must be submitted not later than 15 December 2026 at 10:00 hours.
Clarifications in writing to procurement@lukangawater.co.zm`,
    expected: {
      buyer: "Lukanga Water Supply and Sanitation Company",
      reference: "LWSC/ICT/2026/014",
      title: "Supply and installation of a fibre wide area network linking six depots",
      closingDate: "15 December 2026",
      clarificationEmail: "procurement@lukangawater.co.zm",
      estimatedValue: 4800000,
      currency: "ZMW",
      bidSecurity: 96000,
    },
    reply: {
      fields: {
        buyer: f(
          "Lukanga Water Supply and Sanitation Company",
          "Procuring entity: Lukanga Water Supply and Sanitation Company",
        ),
        reference: f("LWSC/ICT/2026/014", "Tender No: LWSC/ICT/2026/014"),
        title: f(
          "Supply and installation of a fibre wide area network linking six depots",
          "Supply and installation of a fibre wide area network linking six depots.",
        ),
        closingDate: f("15 December 2026", "not later than 15 December 2026"),
        clarificationEmail: f(
          "procurement@lukangawater.co.zm",
          "Clarifications in writing to procurement@lukangawater.co.zm",
        ),
        estimatedValue: f(4800000, "Estimated budget: K4,800,000."),
        currency: f("ZMW", "Estimated budget: K4,800,000."),
        bidSecurity: f(96000, "A bid security of K96,000"),
      },
    },
  },
  {
    id: "td-02",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Kafue District Health Office
Tender No: KDHO/PROC/2026/031
Supply of internet connectivity to twelve rural health posts.
Estimated budget: K1,350,000.
A bid security of K27,000 must accompany each bid.
Bids must be submitted not later than 8 January 2027 at 10:00 hours.
Clarifications in writing to tenders@kafuedho.gov.zm`,
    expected: {
      buyer: "Kafue District Health Office",
      reference: "KDHO/PROC/2026/031",
      title: "Supply of internet connectivity to twelve rural health posts",
      closingDate: "8 January 2027",
      clarificationEmail: "tenders@kafuedho.gov.zm",
      estimatedValue: 1350000,
      currency: "ZMW",
      bidSecurity: 27000,
    },
    reply: {
      fields: {
        buyer: f("Kafue District Health Office", "Procuring entity: Kafue District Health Office"),
        reference: f("KDHO/PROC/2026/031", "Tender No: KDHO/PROC/2026/031"),
        title: f(
          "Supply of internet connectivity to twelve rural health posts",
          "Supply of internet connectivity to twelve rural health posts.",
        ),
        closingDate: f("8 January 2027", "not later than 8 January 2027"),
        clarificationEmail: f(
          "tenders@kafuedho.gov.zm",
          "Clarifications in writing to tenders@kafuedho.gov.zm",
        ),
        estimatedValue: f(1350000, "Estimated budget: K1,350,000."),
        currency: f("ZMW", "Estimated budget: K1,350,000."),
        bidSecurity: f(27000, "A bid security of K27,000"),
      },
    },
  },
  {
    id: "td-03",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Copperbelt Teaching Hospital
Tender No: CTH/ICT/2026/07
Upgrade of the hospital data centre and backup power.
Estimated budget: K2.5 million.
A bid security of K50,000 must accompany each bid.
Bids must be submitted not later than 22 December 2026 at 10:00 hours.
Clarifications in writing to procurement@cbth.gov.zm`,
    expected: {
      buyer: "Copperbelt Teaching Hospital",
      reference: "CTH/ICT/2026/07",
      title: "Upgrade of the hospital data centre and backup power",
      closingDate: "22 December 2026",
      clarificationEmail: "procurement@cbth.gov.zm",
      estimatedValue: 2500000,
      currency: "ZMW",
      bidSecurity: 50000,
    },
    reply: {
      fields: {
        buyer: f("Copperbelt Teaching Hospital", "Procuring entity: Copperbelt Teaching Hospital"),
        reference: f("CTH/ICT/2026/07", "Tender No: CTH/ICT/2026/07"),
        title: f(
          "Upgrade of the hospital data centre and backup power",
          "Upgrade of the hospital data centre and backup power.",
        ),
        closingDate: f("22 December 2026", "not later than 22 December 2026"),
        clarificationEmail: f(
          "procurement@cbth.gov.zm",
          "Clarifications in writing to procurement@cbth.gov.zm",
        ),
        estimatedValue: f(2500000, "Estimated budget: K2.5 million."),
        currency: f("ZMW", "Estimated budget: K2.5 million."),
        bidSecurity: f(50000, "A bid security of K50,000"),
      },
    },
  },
  {
    id: "td-04",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Mansa Municipal Council
Tender No: MMC/TEN/2026/112
Installation of CCTV and a network operations room at the civic centre.
A bid security of K15,000 must accompany each bid.
Bids must be submitted not later than 19 January 2027 at 10:00 hours.
Clarifications in writing to clerk@mansacouncil.gov.zm`,
    expected: {
      buyer: "Mansa Municipal Council",
      reference: "MMC/TEN/2026/112",
      title: "Installation of CCTV and a network operations room at the civic centre",
      closingDate: "19 January 2027",
      clarificationEmail: "clerk@mansacouncil.gov.zm",
      bidSecurity: 15000,
    },
    // Wrong: there is no budget in the notice; the value is invented. Dropped.
    reply: {
      fields: {
        buyer: f("Mansa Municipal Council", "Procuring entity: Mansa Municipal Council"),
        reference: f("MMC/TEN/2026/112", "Tender No: MMC/TEN/2026/112"),
        title: f(
          "Installation of CCTV and a network operations room at the civic centre",
          "Installation of CCTV and a network operations room at the civic centre.",
        ),
        closingDate: f("19 January 2027", "not later than 19 January 2027"),
        clarificationEmail: f(
          "clerk@mansacouncil.gov.zm",
          "Clarifications in writing to clerk@mansacouncil.gov.zm",
        ),
        bidSecurity: f(15000, "A bid security of K15,000"),
        estimatedValue: f(
          2000000,
          "Installation of CCTV and a network operations room at the civic centre.",
        ),
      },
    },
  },
  {
    id: "td-05",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Zambezi River Lodges Trust
Tender No: ZRLT/RFQ/2026/005
Satellite internet for four remote lodges.
Estimated budget: USD 120,000.
A bid security of US$ 2,400 must accompany each bid.
Bids must be submitted not later than 12 December 2026 at 10:00 hours.
Clarifications in writing to bids@zrltrust.org`,
    expected: {
      buyer: "Zambezi River Lodges Trust",
      reference: "ZRLT/RFQ/2026/005",
      title: "Satellite internet for four remote lodges",
      closingDate: "12 December 2026",
      clarificationEmail: "bids@zrltrust.org",
      estimatedValue: 120000,
      currency: "USD",
      bidSecurity: 2400,
    },
    reply: {
      fields: {
        buyer: f("Zambezi River Lodges Trust", "Procuring entity: Zambezi River Lodges Trust"),
        reference: f("ZRLT/RFQ/2026/005", "Tender No: ZRLT/RFQ/2026/005"),
        title: f(
          "Satellite internet for four remote lodges",
          "Satellite internet for four remote lodges.",
        ),
        closingDate: f("12 December 2026", "not later than 12 December 2026"),
        clarificationEmail: f(
          "bids@zrltrust.org",
          "Clarifications in writing to bids@zrltrust.org",
        ),
        estimatedValue: f(120000, "Estimated budget: USD 120,000."),
        currency: f("USD", "Estimated budget: USD 120,000."),
        bidSecurity: f(2400, "A bid security of US$ 2,400"),
      },
    },
  },
  {
    id: "td-06",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Chingola Water and Sewerage Company
Tender No: CWSC/ICT/2026/019
Supply of a SCADA radio link network.
Estimated budget: K3,200,000.
A bid security of K64,000 must accompany each bid.
Bids must be submitted not later than 5 February 2027 at 10:00 hours.
Clarifications in writing to procurement@chingolawater.co.zm`,
    expected: {
      buyer: "Chingola Water and Sewerage Company",
      reference: "CWSC/ICT/2026/019",
      title: "Supply of a SCADA radio link network",
      closingDate: "5 February 2027",
      clarificationEmail: "procurement@chingolawater.co.zm",
      estimatedValue: 3200000,
      currency: "ZMW",
      bidSecurity: 64000,
    },
    // Wrong: a currency outside the list. Dropped.
    reply: {
      fields: {
        buyer: f(
          "Chingola Water and Sewerage Company",
          "Procuring entity: Chingola Water and Sewerage Company",
        ),
        reference: f("CWSC/ICT/2026/019", "Tender No: CWSC/ICT/2026/019"),
        title: f("Supply of a SCADA radio link network", "Supply of a SCADA radio link network."),
        closingDate: f("5 February 2027", "not later than 5 February 2027"),
        clarificationEmail: f(
          "procurement@chingolawater.co.zm",
          "Clarifications in writing to procurement@chingolawater.co.zm",
        ),
        estimatedValue: f(3200000, "Estimated budget: K3,200,000."),
        currency: f("EUR", "Estimated budget: K3,200,000."),
        bidSecurity: f(64000, "A bid security of K64,000"),
      },
    },
  },
  {
    id: "td-07",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Northern Province Education Office
Tender No: NPEO/ICT/2026/044
Computer laboratories and internet for twenty secondary schools.
Estimated budget: K6,750,000.
A bid security of K135,000 must accompany each bid.
Bids must be submitted not later than 30 January 2027 at 10:00 hours.
Clarifications in writing to tenders@npeo.gov.zm`,
    expected: {
      buyer: "Northern Province Education Office",
      reference: "NPEO/ICT/2026/044",
      title: "Computer laboratories and internet for twenty secondary schools",
      closingDate: "30 January 2027",
      clarificationEmail: "tenders@npeo.gov.zm",
      estimatedValue: 6750000,
      currency: "ZMW",
      bidSecurity: 135000,
    },
    reply: {
      fields: {
        buyer: f(
          "Northern Province Education Office",
          "Procuring entity: Northern Province Education Office",
        ),
        reference: f("NPEO/ICT/2026/044", "Tender No: NPEO/ICT/2026/044"),
        title: f(
          "Computer laboratories and internet for twenty secondary schools",
          "Computer laboratories and internet for twenty secondary schools.",
        ),
        closingDate: f("30 January 2027", "not later than 30 January 2027"),
        clarificationEmail: f(
          "tenders@npeo.gov.zm",
          "Clarifications in writing to tenders@npeo.gov.zm",
        ),
        estimatedValue: f(6750000, "Estimated budget: K6,750,000."),
        currency: f("ZMW", "Estimated budget: K6,750,000."),
        bidSecurity: f(135000, "A bid security of K135,000"),
      },
    },
  },
  {
    id: "td-08",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Kitwe City Council
Tender No: KCC/PROC/2026/208
Smart street lighting with a wireless control network.
Estimated budget: K9,100,000.
A bid security of K182,000 must accompany each bid.
Bids must be submitted not later than 14 January 2027 at 10:00 hours.
Clarifications in writing to procurement@kitwecouncil.gov.zm`,
    expected: {
      buyer: "Kitwe City Council",
      reference: "KCC/PROC/2026/208",
      title: "Smart street lighting with a wireless control network",
      closingDate: "14 January 2027",
      clarificationEmail: "procurement@kitwecouncil.gov.zm",
      estimatedValue: 9100000,
      currency: "ZMW",
      bidSecurity: 182000,
    },
    // Wrong: ten times the printed budget. Dropped (not in the quote).
    reply: {
      fields: {
        buyer: f("Kitwe City Council", "Procuring entity: Kitwe City Council"),
        reference: f("KCC/PROC/2026/208", "Tender No: KCC/PROC/2026/208"),
        title: f(
          "Smart street lighting with a wireless control network",
          "Smart street lighting with a wireless control network.",
        ),
        closingDate: f("14 January 2027", "not later than 14 January 2027"),
        clarificationEmail: f(
          "procurement@kitwecouncil.gov.zm",
          "Clarifications in writing to procurement@kitwecouncil.gov.zm",
        ),
        estimatedValue: f(91000000, "Estimated budget: K9,100,000."),
        currency: f("ZMW", "Estimated budget: K9,100,000."),
        bidSecurity: f(182000, "A bid security of K182,000"),
      },
    },
  },
  {
    id: "td-09",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Lusaka Grain Marketing Board
Tender No: LGMB/ICT/2026/015
Wide area network for twenty-four grain depots.
Estimated budget: K5,600,000.
A bid security of K112,000 must accompany each bid.
Bids must be submitted not later than 18 December 2026 at 10:00 hours.
Clarifications in writing to tenders@lgmb.co.zm`,
    expected: {
      buyer: "Lusaka Grain Marketing Board",
      reference: "LGMB/ICT/2026/015",
      title: "Wide area network for twenty-four grain depots",
      closingDate: "18 December 2026",
      clarificationEmail: "tenders@lgmb.co.zm",
      estimatedValue: 5600000,
      currency: "ZMW",
      bidSecurity: 112000,
    },
    reply: {
      fields: {
        buyer: f("Lusaka Grain Marketing Board", "Procuring entity: Lusaka Grain Marketing Board"),
        reference: f("LGMB/ICT/2026/015", "Tender No: LGMB/ICT/2026/015"),
        title: f(
          "Wide area network for twenty-four grain depots",
          "Wide area network for twenty-four grain depots.",
        ),
        closingDate: f("18 December 2026", "not later than 18 December 2026"),
        clarificationEmail: f(
          "tenders@lgmb.co.zm",
          "Clarifications in writing to tenders@lgmb.co.zm",
        ),
        estimatedValue: f(5600000, "Estimated budget: K5,600,000."),
        currency: f("ZMW", "Estimated budget: K5,600,000."),
        bidSecurity: f(112000, "A bid security of K112,000"),
      },
    },
  },
  {
    id: "td-10",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Solwezi General Hospital
Tender No: SGH/TEN/2026/062
Hospital management system hosting and connectivity.
Estimated budget: K2,100,000.
A bid security of K42,000 must accompany each bid.
Bids must be submitted not later than 27 January 2027 at 10:00 hours.
Clarifications in writing to procurement@solwezigh.gov.zm`,
    expected: {
      buyer: "Solwezi General Hospital",
      reference: "SGH/TEN/2026/062",
      title: "Hospital management system hosting and connectivity",
      closingDate: "27 January 2027",
      clarificationEmail: "procurement@solwezigh.gov.zm",
      estimatedValue: 2100000,
      currency: "ZMW",
      bidSecurity: 42000,
    },
    reply: {
      fields: {
        buyer: f("Solwezi General Hospital", "Procuring entity: Solwezi General Hospital"),
        reference: f("SGH/TEN/2026/062", "Tender No: SGH/TEN/2026/062"),
        title: f(
          "Hospital management system hosting and connectivity",
          "Hospital management system hosting and connectivity.",
        ),
        closingDate: f("27 January 2027", "not later than 27 January 2027"),
        clarificationEmail: f(
          "procurement@solwezigh.gov.zm",
          "Clarifications in writing to procurement@solwezigh.gov.zm",
        ),
        estimatedValue: f(2100000, "Estimated budget: K2,100,000."),
        currency: f("ZMW", "Estimated budget: K2,100,000."),
        bidSecurity: f(42000, "A bid security of K42,000"),
      },
    },
  },
  {
    id: "td-11",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Chipata Municipal Council
Tender No: CMC/ICT/2026/027
Public WiFi at the main market and bus station.
Estimated budget: K780,000.
A bid security of K15,600 must accompany each bid.
Bids must be submitted not later than 10 February 2027 at 10:00 hours.
Clarifications in writing to tenders@chipatacouncil.gov.zm`,
    expected: {
      buyer: "Chipata Municipal Council",
      reference: "CMC/ICT/2026/027",
      title: "Public WiFi at the main market and bus station",
      closingDate: "10 February 2027",
      clarificationEmail: "tenders@chipatacouncil.gov.zm",
      estimatedValue: 780000,
      currency: "ZMW",
      bidSecurity: 15600,
    },
    reply: {
      fields: {
        buyer: f("Chipata Municipal Council", "Procuring entity: Chipata Municipal Council"),
        reference: f("CMC/ICT/2026/027", "Tender No: CMC/ICT/2026/027"),
        title: f(
          "Public WiFi at the main market and bus station",
          "Public WiFi at the main market and bus station.",
        ),
        closingDate: f("10 February 2027", "not later than 10 February 2027"),
        clarificationEmail: f(
          "tenders@chipatacouncil.gov.zm",
          "Clarifications in writing to tenders@chipatacouncil.gov.zm",
        ),
        estimatedValue: f(780000, "Estimated budget: K780,000."),
        currency: f("ZMW", "Estimated budget: K780,000."),
        bidSecurity: f(15600, "A bid security of K15,600"),
      },
    },
  },
  {
    id: "td-12",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Kasama Water and Sewerage Company
Tender No: KWSC/RFQ/2026/009
Office internet and VPN links for five branches.
Estimated budget: K640,000.
Bids must be submitted not later than 16 December 2026 at 10:00 hours.
Clarifications in writing to procurement@kasamawater.co.zm`,
    expected: {
      buyer: "Kasama Water and Sewerage Company",
      reference: "KWSC/RFQ/2026/009",
      title: "Office internet and VPN links for five branches",
      closingDate: "16 December 2026",
      clarificationEmail: "procurement@kasamawater.co.zm",
      estimatedValue: 640000,
      currency: "ZMW",
    },
    reply: {
      fields: {
        buyer: f(
          "Kasama Water and Sewerage Company",
          "Procuring entity: Kasama Water and Sewerage Company",
        ),
        reference: f("KWSC/RFQ/2026/009", "Tender No: KWSC/RFQ/2026/009"),
        title: f(
          "Office internet and VPN links for five branches",
          "Office internet and VPN links for five branches.",
        ),
        closingDate: f("16 December 2026", "not later than 16 December 2026"),
        clarificationEmail: f(
          "procurement@kasamawater.co.zm",
          "Clarifications in writing to procurement@kasamawater.co.zm",
        ),
        estimatedValue: f(640000, "Estimated budget: K640,000."),
        currency: f("ZMW", "Estimated budget: K640,000."),
      },
    },
  },
  {
    id: "td-13",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Mongu College of Education
Tender No: MCE/PROC/2026/018
Campus fibre backbone and student WiFi.
Estimated budget: K1,900,000.
A bid security of K38,000 must accompany each bid.
Bids must be submitted not later than 3 February 2027 at 10:00 hours.
Clarifications in writing to bursar@mongucollege.edu.zm`,
    expected: {
      buyer: "Mongu College of Education",
      reference: "MCE/PROC/2026/018",
      title: "Campus fibre backbone and student WiFi",
      closingDate: "3 February 2027",
      clarificationEmail: "bursar@mongucollege.edu.zm",
      estimatedValue: 1900000,
      currency: "ZMW",
      bidSecurity: 38000,
    },
    reply: {
      fields: {
        buyer: f("Mongu College of Education", "Procuring entity: Mongu College of Education"),
        reference: f("MCE/PROC/2026/018", "Tender No: MCE/PROC/2026/018"),
        title: f(
          "Campus fibre backbone and student WiFi",
          "Campus fibre backbone and student WiFi.",
        ),
        closingDate: f("3 February 2027", "not later than 3 February 2027"),
        clarificationEmail: f(
          "bursar@mongucollege.edu.zm",
          "Clarifications in writing to bursar@mongucollege.edu.zm",
        ),
        estimatedValue: f(1900000, "Estimated budget: K1,900,000."),
        currency: f("ZMW", "Estimated budget: K1,900,000."),
        bidSecurity: f(38000, "A bid security of K38,000"),
      },
    },
  },
  {
    id: "td-14",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Livingstone Tourism Board
Tender No: LTB/ICT/2026/011
Visitor WiFi at the museum and the falls car park.
Estimated budget: K450,000.
A bid security of K9,000 must accompany each bid.
Bids must be submitted not later than 21 January 2027 at 10:00 hours.
Clarifications in writing to tenders@ltboard.org.zm`,
    expected: {
      buyer: "Livingstone Tourism Board",
      reference: "LTB/ICT/2026/011",
      title: "Visitor WiFi at the museum and the falls car park",
      closingDate: "21 January 2027",
      clarificationEmail: "tenders@ltboard.org.zm",
      estimatedValue: 450000,
      currency: "ZMW",
      bidSecurity: 9000,
    },
    reply: {
      fields: {
        buyer: f("Livingstone Tourism Board", "Procuring entity: Livingstone Tourism Board"),
        reference: f("LTB/ICT/2026/011", "Tender No: LTB/ICT/2026/011"),
        title: f(
          "Visitor WiFi at the museum and the falls car park",
          "Visitor WiFi at the museum and the falls car park.",
        ),
        closingDate: f("21 January 2027", "not later than 21 January 2027"),
        clarificationEmail: f(
          "tenders@ltboard.org.zm",
          "Clarifications in writing to tenders@ltboard.org.zm",
        ),
        estimatedValue: f(450000, "Estimated budget: K450,000."),
        currency: f("ZMW", "Estimated budget: K450,000."),
        bidSecurity: f(9000, "A bid security of K9,000"),
      },
    },
  },
  {
    id: "td-15",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Ndola Port Authority
Tender No: NPA/TEN/2026/076
Dry port gate automation and a fibre ring.
Estimated budget: USD 2.2 million.
A bid security of US$ 44,000 must accompany each bid.
Bids must be submitted not later than 11 March 2027 at 10:00 hours.
Clarifications in writing to procurement@ndolaport.co.zm`,
    expected: {
      buyer: "Ndola Port Authority",
      reference: "NPA/TEN/2026/076",
      title: "Dry port gate automation and a fibre ring",
      closingDate: "11 March 2027",
      clarificationEmail: "procurement@ndolaport.co.zm",
      estimatedValue: 2200000,
      currency: "USD",
      bidSecurity: 44000,
    },
    reply: {
      fields: {
        buyer: f("Ndola Port Authority", "Procuring entity: Ndola Port Authority"),
        reference: f("NPA/TEN/2026/076", "Tender No: NPA/TEN/2026/076"),
        title: f(
          "Dry port gate automation and a fibre ring",
          "Dry port gate automation and a fibre ring.",
        ),
        closingDate: f("11 March 2027", "not later than 11 March 2027"),
        clarificationEmail: f(
          "procurement@ndolaport.co.zm",
          "Clarifications in writing to procurement@ndolaport.co.zm",
        ),
        estimatedValue: f(2200000, "Estimated budget: USD 2.2 million."),
        currency: f("USD", "Estimated budget: USD 2.2 million."),
        bidSecurity: f(44000, "A bid security of US$ 44,000"),
      },
    },
  },
  {
    id: "td-16",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Kabwe Municipal Council
Tender No: KMC/ICT/2026/033
Data centre colocation for council systems.
Estimated budget: K1,250,000.
A bid security of K25,000 must accompany each bid.
Bids must be submitted not later than 24 February 2027 at 10:00 hours.
Clarifications in writing to tenders@kabwecouncil.gov.zm`,
    expected: {
      buyer: "Kabwe Municipal Council",
      reference: "KMC/ICT/2026/033",
      title: "Data centre colocation for council systems",
      closingDate: "24 February 2027",
      clarificationEmail: "tenders@kabwecouncil.gov.zm",
      estimatedValue: 1250000,
      currency: "ZMW",
      bidSecurity: 25000,
    },
    // Wrong: not the extraction shape at all. Refused; the rules read it.
    reply: { result: "Tender for data centre colocation, closing 24 February 2027" },
  },
  {
    id: "td-17",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Chililabombwe Community Trust
Tender No: CCT/RFQ/2026/004
Internet for a youth skills centre.
Bids must be submitted not later than 9 December 2026 at 10:00 hours.
Clarifications in writing to office@chililatrust.org`,
    expected: {
      buyer: "Chililabombwe Community Trust",
      reference: "CCT/RFQ/2026/004",
      title: "Internet for a youth skills centre",
      closingDate: "9 December 2026",
      clarificationEmail: "office@chililatrust.org",
    },
    reply: {
      fields: {
        buyer: f(
          "Chililabombwe Community Trust",
          "Procuring entity: Chililabombwe Community Trust",
        ),
        reference: f("CCT/RFQ/2026/004", "Tender No: CCT/RFQ/2026/004"),
        title: f("Internet for a youth skills centre", "Internet for a youth skills centre."),
        closingDate: f("9 December 2026", "not later than 9 December 2026"),
        clarificationEmail: f(
          "office@chililatrust.org",
          "Clarifications in writing to office@chililatrust.org",
        ),
      },
    },
  },
  {
    id: "td-18",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Mazabuka Sugar Outgrowers Association
Tender No: MSOA/PROC/2026/014
Rural radio network for 300 outgrower farms.
Estimated budget: K3,900,000.
A bid security of K78,000 must accompany each bid.
Bids must be submitted not later than 17 February 2027 at 10:00 hours.
Clarifications in writing to procurement@msoa.co.zm`,
    expected: {
      buyer: "Mazabuka Sugar Outgrowers Association",
      reference: "MSOA/PROC/2026/014",
      title: "Rural radio network for 300 outgrower farms",
      closingDate: "17 February 2027",
      clarificationEmail: "procurement@msoa.co.zm",
      estimatedValue: 3900000,
      currency: "ZMW",
      bidSecurity: 78000,
    },
    reply: {
      fields: {
        buyer: f(
          "Mazabuka Sugar Outgrowers Association",
          "Procuring entity: Mazabuka Sugar Outgrowers Association",
        ),
        reference: f("MSOA/PROC/2026/014", "Tender No: MSOA/PROC/2026/014"),
        title: f(
          "Rural radio network for 300 outgrower farms",
          "Rural radio network for 300 outgrower farms.",
        ),
        closingDate: f("17 February 2027", "not later than 17 February 2027"),
        clarificationEmail: f(
          "procurement@msoa.co.zm",
          "Clarifications in writing to procurement@msoa.co.zm",
        ),
        estimatedValue: f(3900000, "Estimated budget: K3,900,000."),
        currency: f("ZMW", "Estimated budget: K3,900,000."),
        bidSecurity: f(78000, "A bid security of K78,000"),
      },
    },
  },
  {
    id: "td-19",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Petauke District Council
Tender No: PDC/TEN/2026/051
Network cabling and internet for the new district offices.
Estimated budget: K960,000.
A bid security of K19,200 must accompany each bid.
Bids must be submitted not later than 28 January 2027 at 10:00 hours.
Clarifications in writing to tenders@petaukecouncil.gov.zm`,
    expected: {
      buyer: "Petauke District Council",
      reference: "PDC/TEN/2026/051",
      title: "Network cabling and internet for the new district offices",
      closingDate: "28 January 2027",
      clarificationEmail: "tenders@petaukecouncil.gov.zm",
      estimatedValue: 960000,
      currency: "ZMW",
      bidSecurity: 19200,
    },
    reply: {
      fields: {
        buyer: f("Petauke District Council", "Procuring entity: Petauke District Council"),
        reference: f("PDC/TEN/2026/051", "Tender No: PDC/TEN/2026/051"),
        title: f(
          "Network cabling and internet for the new district offices",
          "Network cabling and internet for the new district offices.",
        ),
        closingDate: f("28 January 2027", "not later than 28 January 2027"),
        clarificationEmail: f(
          "tenders@petaukecouncil.gov.zm",
          "Clarifications in writing to tenders@petaukecouncil.gov.zm",
        ),
        estimatedValue: f(960000, "Estimated budget: K960,000."),
        currency: f("ZMW", "Estimated budget: K960,000."),
        bidSecurity: f(19200, "A bid security of K19,200"),
      },
    },
  },
  {
    id: "td-20",
    lang: "en",
    source: `Invitation to Bid
Procuring entity: Luanshya Water Utility
Tender No: LWU/ICT/2026/022
Disaster recovery hosting for the billing system.
Estimated budget: K2,800,000.
A bid security of K56,000 must accompany each bid.
Bids must be submitted not later than 6 March 2027 at 10:00 hours.
Clarifications in writing to procurement@luanshyawater.co.zm`,
    expected: {
      buyer: "Luanshya Water Utility",
      reference: "LWU/ICT/2026/022",
      title: "Disaster recovery hosting for the billing system",
      closingDate: "6 March 2027",
      clarificationEmail: "procurement@luanshyawater.co.zm",
      estimatedValue: 2800000,
      currency: "ZMW",
      bidSecurity: 56000,
    },
    reply: {
      fields: {
        buyer: f("Luanshya Water Utility", "Procuring entity: Luanshya Water Utility"),
        reference: f("LWU/ICT/2026/022", "Tender No: LWU/ICT/2026/022"),
        title: f(
          "Disaster recovery hosting for the billing system",
          "Disaster recovery hosting for the billing system.",
        ),
        closingDate: f("6 March 2027", "not later than 6 March 2027"),
        clarificationEmail: f(
          "procurement@luanshyawater.co.zm",
          "Clarifications in writing to procurement@luanshyawater.co.zm",
        ),
        estimatedValue: f(2800000, "Estimated budget: K2,800,000."),
        currency: f("ZMW", "Estimated budget: K2,800,000."),
        bidSecurity: f(56000, "A bid security of K56,000"),
      },
    },
  },
];
