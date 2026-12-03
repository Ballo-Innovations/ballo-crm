// Company profile (E13-29): text from fictional companies' own pages, the values a person read
// from each, and Brutus's recorded reply. Some replies are wrong the way models are wrong (an
// invented number, a sector outside the list, a paraphrase, a quote from nowhere); the checker
// must drop exactly those values.

import type { CompanyProfile } from "../ai/schemas";
import { f, type ExtractionExample } from "./types";

type Example = ExtractionExample<CompanyProfile>;

export const COMPANY_PROFILE_EXAMPLES: Example[] = [
  {
    id: "cp-01",
    lang: "en",
    source: `Chambeshi Ridge Mining Ltd
We provide copper ore haulage and processing for the Copperbelt.
Head office: Plot 14 Freedom Avenue, Kitwe.
Call +260 212 224 310 or write to info@chambeshiridge.co.zm.`,
    expected: {
      companyName: "Chambeshi Ridge Mining Ltd",
      sector: "MINING",
      town: "Kitwe",
      phone: "+260 212 224 310",
      email: "info@chambeshiridge.co.zm",
      services: "copper ore haulage and processing",
    },
    reply: {
      fields: {
        companyName: f("Chambeshi Ridge Mining Ltd", "Chambeshi Ridge Mining Ltd"),
        sector: f("MINING", "We provide copper ore haulage and processing"),
        town: f("Kitwe", "Head office: Plot 14 Freedom Avenue, Kitwe."),
        phone: f("+260 212 224 310", "Call +260 212 224 310"),
        email: f("info@chambeshiridge.co.zm", "write to info@chambeshiridge.co.zm"),
        services: f(
          "copper ore haulage and processing",
          "We provide copper ore haulage and processing",
        ),
      },
    },
  },
  {
    id: "cp-02",
    lang: "en",
    source: `Mukuba Savings Bank
Savings accounts and SME loans for traders across the north.
Visit us at Broadway, Ndola. Telephone +260 212 615 000.
Email hello@mukubasavings.co.zm`,
    expected: {
      companyName: "Mukuba Savings Bank",
      sector: "BANKING",
      town: "Ndola",
      phone: "+260 212 615 000",
      email: "hello@mukubasavings.co.zm",
      services: "Savings accounts and SME loans",
    },
    reply: {
      fields: {
        companyName: f("Mukuba Savings Bank", "Mukuba Savings Bank"),
        sector: f("BANKING", "Mukuba Savings Bank"),
        town: f("Ndola", "Visit us at Broadway, Ndola."),
        phone: f("+260 212 615 000", "Telephone +260 212 615 000"),
        email: f("hello@mukubasavings.co.zm", "Email hello@mukubasavings.co.zm"),
        services: f("Savings accounts and SME loans", "Savings accounts and SME loans for traders"),
      },
    },
  },
  {
    id: "cp-03",
    lang: "en",
    source: `Lwangwa Solar Systems
Solar home systems and mini-grids for farms and lodges in Eastern Province.
Our showroom is on Umodzi Highway, Chipata.
WhatsApp or call 0977 410 228 | sales@lwangwasolar.co.zm`,
    expected: {
      companyName: "Lwangwa Solar Systems",
      sector: "ENERGY",
      town: "Chipata",
      phone: "0977 410 228",
      email: "sales@lwangwasolar.co.zm",
      services: "Solar home systems and mini-grids",
    },
    reply: {
      fields: {
        companyName: f("Lwangwa Solar Systems", "Lwangwa Solar Systems"),
        sector: f("ENERGY", "Solar home systems and mini-grids"),
        town: f("Chipata", "Our showroom is on Umodzi Highway, Chipata."),
        phone: f("0977 410 228", "call 0977 410 228"),
        email: f("sales@lwangwasolar.co.zm", "sales@lwangwasolar.co.zm"),
        // Wrong: a paraphrase, not the page's words. Dropped.
        services: f("sells solar panels to farmers", "Solar home systems and mini-grids for farms"),
      },
    },
  },
  {
    id: "cp-04",
    lang: "en",
    source: `Kafubu Valley Academy
A day and boarding school offering primary and secondary education.
Kafubu Road, Ndola | +260 212 650 431 | admissions@kafubuacademy.edu.zm`,
    expected: {
      companyName: "Kafubu Valley Academy",
      sector: "EDUCATION_HEALTH",
      town: "Ndola",
      phone: "+260 212 650 431",
      email: "admissions@kafubuacademy.edu.zm",
      services: "primary and secondary education",
    },
    reply: {
      fields: {
        companyName: f("Kafubu Valley Academy", "Kafubu Valley Academy"),
        sector: f("EDUCATION_HEALTH", "A day and boarding school"),
        town: f("Ndola", "Kafubu Road, Ndola"),
        phone: f("+260 212 650 431", "+260 212 650 431"),
        email: f("admissions@kafubuacademy.edu.zm", "admissions@kafubuacademy.edu.zm"),
        services: f("primary and secondary education", "offering primary and secondary education"),
      },
    },
  },
  {
    id: "cp-05",
    lang: "en",
    source: `Zongwe Fresh Supermarkets
Twelve supermarkets selling fresh produce and groceries.
Head office: Cairo Road, Lusaka. Customer line 0966 300 120.
customercare@zongwefresh.co.zm`,
    expected: {
      companyName: "Zongwe Fresh Supermarkets",
      sector: "RETAIL",
      town: "Lusaka",
      phone: "0966 300 120",
      email: "customercare@zongwefresh.co.zm",
      services: "fresh produce and groceries",
    },
    reply: {
      fields: {
        companyName: f("Zongwe Fresh Supermarkets", "Zongwe Fresh Supermarkets"),
        sector: f("RETAIL", "Twelve supermarkets selling fresh produce"),
        town: f("Lusaka", "Head office: Cairo Road, Lusaka."),
        phone: f("0966 300 120", "Customer line 0966 300 120."),
        email: f("customercare@zongwefresh.co.zm", "customercare@zongwefresh.co.zm"),
        services: f("fresh produce and groceries", "selling fresh produce and groceries"),
      },
    },
  },
  {
    id: "cp-06",
    lang: "en",
    source: `Kalombo Community Clinic
Outpatient care, maternity and a pharmacy for Mansa and nearby villages.
Find us next to Mansa General Post Office. Phone +260 212 821 774.`,
    expected: {
      companyName: "Kalombo Community Clinic",
      sector: "EDUCATION_HEALTH",
      town: "Mansa",
      phone: "+260 212 821 774",
      services: "Outpatient care, maternity and a pharmacy",
    },
    reply: {
      fields: {
        companyName: f("Kalombo Community Clinic", "Kalombo Community Clinic"),
        sector: f("EDUCATION_HEALTH", "Kalombo Community Clinic"),
        town: f("Mansa", "Outpatient care, maternity and a pharmacy for Mansa"),
        phone: f("+260 212 821 774", "Phone +260 212 821 774."),
        // Wrong: an address made up from the name. Dropped (not in the text).
        email: f("info@kalombo.co.zm", "Phone +260 212 821 774."),
        services: f(
          "Outpatient care, maternity and a pharmacy",
          "Outpatient care, maternity and a pharmacy for Mansa",
        ),
      },
    },
  },
  {
    id: "cp-07",
    lang: "en",
    source: `Mosi Falls View Lodge
Twenty riverside chalets, a restaurant and sunset cruises on the Zambezi.
Mosi-oa-Tunya Road, Livingstone. Reservations 0213 322 905, stay@mosifallsview.co.zm`,
    expected: {
      companyName: "Mosi Falls View Lodge",
      town: "Livingstone",
      phone: "0213 322 905",
      email: "stay@mosifallsview.co.zm",
      services: "riverside chalets, a restaurant and sunset cruises",
    },
    reply: {
      fields: {
        companyName: f("Mosi Falls View Lodge", "Mosi Falls View Lodge"),
        // Wrong: a sector that is not in the list. Dropped.
        sector: f("TOURISM", "Twenty riverside chalets"),
        town: f("Livingstone", "Mosi-oa-Tunya Road, Livingstone."),
        phone: f("0213 322 905", "Reservations 0213 322 905"),
        email: f("stay@mosifallsview.co.zm", "stay@mosifallsview.co.zm"),
        services: f(
          "riverside chalets, a restaurant and sunset cruises",
          "Twenty riverside chalets, a restaurant and sunset cruises on the Zambezi.",
        ),
      },
    },
  },
  {
    id: "cp-08",
    lang: "en",
    source: `Kasempa Water Trust
A non-profit drilling boreholes and training water committees in North-Western Province.
Office: Independence Avenue, Solwezi. Email water@kasempatrust.org`,
    expected: {
      companyName: "Kasempa Water Trust",
      sector: "NGO",
      town: "Solwezi",
      email: "water@kasempatrust.org",
      services: "drilling boreholes and training water committees",
    },
    reply: {
      fields: {
        companyName: f("Kasempa Water Trust", "Kasempa Water Trust"),
        sector: f("NGO", "A non-profit drilling boreholes"),
        town: f("Solwezi", "Office: Independence Avenue, Solwezi."),
        email: f("water@kasempatrust.org", "Email water@kasempatrust.org"),
        services: f(
          "drilling boreholes and training water committees",
          "drilling boreholes and training water committees",
        ),
      },
    },
  },
  {
    id: "cp-09",
    lang: "en",
    source: `Mpika Town Council
The council runs markets, roads, water and refuse services for Mpika district.
Civic Centre, Great North Road, Mpika. Switchboard +260 214 370 112.
Write to the Town Clerk at clerk@mpikacouncil.gov.zm`,
    expected: {
      companyName: "Mpika Town Council",
      sector: "GOVERNMENT",
      town: "Mpika",
      phone: "+260 214 370 112",
      email: "clerk@mpikacouncil.gov.zm",
      services: "markets, roads, water and refuse services",
    },
    reply: {
      fields: {
        companyName: f("Mpika Town Council", "Mpika Town Council"),
        sector: f("GOVERNMENT", "The council runs markets"),
        town: f("Mpika", "Civic Centre, Great North Road, Mpika."),
        phone: f("+260 214 370 112", "Switchboard +260 214 370 112."),
        // Wrong: the quote is not on the page. Dropped.
        email: f("clerk@mpikacouncil.gov.zm", "Contact: clerk@mpikacouncil.gov.zm"),
        services: f(
          "markets, roads, water and refuse services",
          "runs markets, roads, water and refuse services",
        ),
      },
    },
  },
  {
    id: "cp-10",
    lang: "en",
    source: `Luapula Hardware Stores
Cement, roofing sheets, plumbing and tools at trade prices.
Two stores on Chitimukulu Road, Mansa. Call 0955 781 402.`,
    expected: {
      companyName: "Luapula Hardware Stores",
      sector: "RETAIL",
      town: "Mansa",
      phone: "0955 781 402",
      services: "Cement, roofing sheets, plumbing and tools",
    },
    reply: {
      fields: {
        companyName: f("Luapula Hardware Stores", "Luapula Hardware Stores"),
        sector: f("RETAIL", "Two stores on Chitimukulu Road"),
        town: f("Mansa", "Two stores on Chitimukulu Road, Mansa."),
        phone: f("0955 781 402", "Call 0955 781 402."),
        services: f(
          "Cement, roofing sheets, plumbing and tools",
          "Cement, roofing sheets, plumbing and tools at trade prices.",
        ),
      },
    },
  },
  {
    id: "cp-11",
    lang: "en",
    source: `Kabwe Cobalt Refiners
Cobalt and zinc recovery from historic tailings.
Plant: Industrial Area, Kabwe. +260 215 224 880. enquiries@kabwecobalt.co.zm`,
    expected: {
      companyName: "Kabwe Cobalt Refiners",
      sector: "MINING",
      town: "Kabwe",
      phone: "+260 215 224 880",
      email: "enquiries@kabwecobalt.co.zm",
      services: "Cobalt and zinc recovery from historic tailings",
    },
    reply: {
      fields: {
        companyName: f("Kabwe Cobalt Refiners", "Kabwe Cobalt Refiners"),
        sector: f("MINING", "Cobalt and zinc recovery from historic tailings."),
        town: f("Kabwe", "Plant: Industrial Area, Kabwe."),
        phone: f("+260 215 224 880", "+260 215 224 880"),
        email: f("enquiries@kabwecobalt.co.zm", "enquiries@kabwecobalt.co.zm"),
        services: f(
          "Cobalt and zinc recovery from historic tailings",
          "Cobalt and zinc recovery from historic tailings.",
        ),
      },
    },
  },
  {
    id: "cp-12",
    lang: "en",
    source: `Nkana Microfinance
Microfinance loans for market traders and small farmers since 2011.
Branch: Obote Avenue, Kitwe. Phone 0976 554 019, loans@nkanamicro.co.zm`,
    expected: {
      companyName: "Nkana Microfinance",
      sector: "BANKING",
      town: "Kitwe",
      phone: "0976 554 019",
      email: "loans@nkanamicro.co.zm",
      services: "Microfinance loans for market traders and small farmers",
    },
    reply: {
      fields: {
        companyName: f("Nkana Microfinance", "Nkana Microfinance"),
        sector: f("BANKING", "Microfinance loans for market traders"),
        town: f("Kitwe", "Branch: Obote Avenue, Kitwe."),
        phone: f("0976 554 019", "Phone 0976 554 019"),
        email: f("loans@nkanamicro.co.zm", "loans@nkanamicro.co.zm"),
        services: f(
          "Microfinance loans for market traders and small farmers",
          "Microfinance loans for market traders and small farmers since 2011.",
        ),
      },
    },
  },
  {
    id: "cp-13",
    lang: "en",
    source: `Siavonga Hydro Services
Maintenance of turbines and switchgear for small hydro and electricity utilities.
Lakeshore Road, Siavonga. 0211 511 640`,
    expected: {
      companyName: "Siavonga Hydro Services",
      sector: "ENERGY",
      town: "Siavonga",
      phone: "0211 511 640",
      services: "Maintenance of turbines and switchgear",
    },
    reply: {
      fields: {
        companyName: f("Siavonga Hydro Services", "Siavonga Hydro Services"),
        sector: f("ENERGY", "small hydro and electricity utilities"),
        town: f("Siavonga", "Lakeshore Road, Siavonga."),
        phone: f("0211 511 640", "0211 511 640"),
        services: f(
          "Maintenance of turbines and switchgear",
          "Maintenance of turbines and switchgear for small hydro",
        ),
      },
    },
  },
  {
    id: "cp-14",
    lang: "en",
    source: `Chongwe Technical College
Diplomas in electrical engineering, plumbing and ICT.
Great East Road, Lusaka. Registry +260 211 840 990, registry@chongwetech.edu.zm`,
    expected: {
      companyName: "Chongwe Technical College",
      sector: "EDUCATION_HEALTH",
      town: "Lusaka",
      phone: "+260 211 840 990",
      email: "registry@chongwetech.edu.zm",
      services: "Diplomas in electrical engineering, plumbing and ICT",
    },
    reply: {
      fields: {
        companyName: f("Chongwe Technical College", "Chongwe Technical College"),
        sector: f("EDUCATION_HEALTH", "Chongwe Technical College"),
        town: f("Lusaka", "Great East Road, Lusaka."),
        phone: f("+260 211 840 990", "Registry +260 211 840 990"),
        email: f("registry@chongwetech.edu.zm", "registry@chongwetech.edu.zm"),
        services: f(
          "Diplomas in electrical engineering, plumbing and ICT",
          "Diplomas in electrical engineering, plumbing and ICT.",
        ),
      },
    },
  },
  {
    id: "cp-15",
    lang: "en",
    source: `Kafue Gorge Agro
Irrigated maize, soya and wheat on 1,200 hectares near Kafue.
Contact the farm office through our website form.`,
    expected: {
      companyName: "Kafue Gorge Agro",
      town: "Kafue",
      services: "Irrigated maize, soya and wheat",
    },
    reply: {
      fields: {
        companyName: f("Kafue Gorge Agro", "Kafue Gorge Agro"),
        town: f("Kafue", "on 1,200 hectares near Kafue."),
        // Wrong: an invented phone number. Dropped.
        phone: f("+260 211 000 111", "Contact the farm office through our website form."),
        services: f(
          "Irrigated maize, soya and wheat",
          "Irrigated maize, soya and wheat on 1,200 hectares",
        ),
      },
    },
  },
  {
    id: "cp-16",
    lang: "en",
    source: `Bangweulu Wetlands Foundation
A charity protecting the wetlands and supporting fishing communities.
Base: Mbala Road, Kasama. foundation@bangweulu.org | 0962 118 400`,
    expected: {
      companyName: "Bangweulu Wetlands Foundation",
      sector: "NGO",
      town: "Kasama",
      phone: "0962 118 400",
      email: "foundation@bangweulu.org",
      services: "protecting the wetlands and supporting fishing communities",
    },
    reply: {
      fields: {
        companyName: f("Bangweulu Wetlands Foundation", "Bangweulu Wetlands Foundation"),
        sector: f("NGO", "A charity protecting the wetlands"),
        town: f("Kasama", "Base: Mbala Road, Kasama."),
        phone: f("0962 118 400", "0962 118 400"),
        email: f("foundation@bangweulu.org", "foundation@bangweulu.org"),
        services: f(
          "protecting the wetlands and supporting fishing communities",
          "A charity protecting the wetlands and supporting fishing communities.",
        ),
      },
    },
  },
  {
    id: "cp-17",
    lang: "en",
    source: `Mazabuka Sugar Wholesale
Wholesale sugar, cooking oil and flour for shops in Southern Province.
Depot: Lusaka Road, Mazabuka. Orders 0977 902 551.`,
    expected: {
      companyName: "Mazabuka Sugar Wholesale",
      sector: "RETAIL",
      town: "Mazabuka",
      phone: "0977 902 551",
      services: "Wholesale sugar, cooking oil and flour",
    },
    reply: {
      fields: {
        companyName: f("Mazabuka Sugar Wholesale", "Mazabuka Sugar Wholesale"),
        sector: f("RETAIL", "Wholesale sugar, cooking oil and flour for shops"),
        // Wrong town: Lusaka is the road's name. The quote has it, so the checker keeps it; the
        // labelled set counts it as a wrong value against precision.
        town: f("Lusaka", "Depot: Lusaka Road, Mazabuka."),
        phone: f("0977 902 551", "Orders 0977 902 551."),
        services: f(
          "Wholesale sugar, cooking oil and flour",
          "Wholesale sugar, cooking oil and flour for shops",
        ),
      },
    },
  },
  {
    id: "cp-18",
    lang: "en",
    source: `Chililabombwe Quarry Works
Crushed stone and aggregate from our quarry for roads and construction.
Konkola Road, Chililabombwe. Sales +260 212 380 245, sales@chililaquarry.co.zm`,
    expected: {
      companyName: "Chililabombwe Quarry Works",
      sector: "MINING",
      town: "Chililabombwe",
      phone: "+260 212 380 245",
      email: "sales@chililaquarry.co.zm",
      services: "Crushed stone and aggregate",
    },
    reply: {
      fields: {
        companyName: f("Chililabombwe Quarry Works", "Chililabombwe Quarry Works"),
        sector: f("MINING", "Crushed stone and aggregate from our quarry"),
        town: f("Chililabombwe", "Konkola Road, Chililabombwe."),
        phone: f("+260 212 380 245", "Sales +260 212 380 245"),
        email: f("sales@chililaquarry.co.zm", "sales@chililaquarry.co.zm"),
        services: f("Crushed stone and aggregate", "Crushed stone and aggregate from our quarry"),
      },
    },
  },
  {
    id: "cp-19",
    lang: "en",
    source: `Choma Municipal Council
Licences, rates, markets and the bus station for Choma.
Civic Centre, Choma. +260 213 220 301`,
    expected: {
      companyName: "Choma Municipal Council",
      sector: "GOVERNMENT",
      town: "Choma",
      phone: "+260 213 220 301",
      services: "Licences, rates, markets and the bus station",
    },
    reply: {
      fields: {
        companyName: f("Choma Municipal Council", "Choma Municipal Council"),
        sector: f("GOVERNMENT", "Choma Municipal Council"),
        town: f("Choma", "Civic Centre, Choma."),
        phone: f("+260 213 220 301", "+260 213 220 301"),
        services: f(
          "Licences, rates, markets and the bus station",
          "Licences, rates, markets and the bus station for Choma.",
        ),
      },
    },
  },
  {
    id: "cp-20",
    lang: "en",
    source: `Mongu Pharmacy Plus
A pharmacy and health shop with free blood pressure checks.
Lewanika Road, Mongu. 0979 640 213, mongupharmacy@outlook.example`,
    expected: {
      companyName: "Mongu Pharmacy Plus",
      sector: "EDUCATION_HEALTH",
      town: "Mongu",
      phone: "0979 640 213",
      email: "mongupharmacy@outlook.example",
      services: "A pharmacy and health shop",
    },
    reply: {
      fields: {
        companyName: f("Mongu Pharmacy Plus", "Mongu Pharmacy Plus"),
        sector: f("EDUCATION_HEALTH", "A pharmacy and health shop"),
        town: f("Mongu", "Lewanika Road, Mongu."),
        phone: f("0979 640 213", "0979 640 213"),
        email: f("mongupharmacy@outlook.example", "mongupharmacy@outlook.example"),
        services: f(
          "A pharmacy and health shop",
          "A pharmacy and health shop with free blood pressure checks.",
        ),
      },
    },
  },
  {
    id: "cp-21",
    lang: "en",
    source: `Mufulira Connect
An internet service provider with fixed wireless and fibre for homes and businesses.
Kantanshi Road, Mufulira. Support 0212 411 090, hello@mufuliraconnect.co.zm`,
    expected: {
      companyName: "Mufulira Connect",
      sector: "TELECOMS",
      town: "Mufulira",
      phone: "0212 411 090",
      email: "hello@mufuliraconnect.co.zm",
      services: "fixed wireless and fibre for homes and businesses",
    },
    reply: {
      fields: {
        companyName: f("Mufulira Connect", "Mufulira Connect"),
        sector: f("TELECOMS", "An internet service provider"),
        town: f("Mufulira", "Kantanshi Road, Mufulira."),
        phone: f("0212 411 090", "Support 0212 411 090"),
        email: f("hello@mufuliraconnect.co.zm", "hello@mufuliraconnect.co.zm"),
        services: f(
          "fixed wireless and fibre for homes and businesses",
          "with fixed wireless and fibre for homes and businesses.",
        ),
      },
    },
  },
];
