import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  Nifty500MemberRecord,
  Nifty500SectorBreadth,
  Nifty500StockCoverageSnapshot,
  Nifty500UniverseBreadthReport,
  Nifty500UniverseValidation,
  PerInstrumentFreshnessState,
  RawRow,
  SubscriptionCoverageSummary,
  TimeframeKey,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const SECTOR_WEIGHT_PRESETS: Array<{
  sector: string;
  industry: string;
  baseWeight: number;
  symbols: string[];
}> = [
  {
    sector: "Financial Services",
    industry: "Banking & Finance",
    baseWeight: 33.5,
    symbols: [
      "HDFCBANK", "ICICIBANK", "SBIN", "KOTAKBANK", "AXISBANK", "BAJFINANCE", "BAJAJFINSV",
      "JIOFIN", "INDUSINDBK", "BANKBARODA", "PNB", "CANBK", "UNIONBANK", "INDIANB", "BANKINDIA",
      "IOB", "MAHABANK", "CENTRALBK", "UCOBANK", "IDBI", "FEDERALBNK", "IDFCFIRSTB", "AUBANK",
      "BANDHANBNK", "RBLBANK", "KARURVYSYA", "CUB", "YESBANK", "SOUTHBANK", "CSBBANK",
      "SHRIRAMFIN", "CHOLAFIN", "MUTHOOTFIN", "M&MFIN", "LICHSGFIN", "POONAWALLA", "MANAPPURAM",
      "LTF", "ABCAPITAL", "RECLTD", "PFC", "IRFC", "HUDCO", "IREDA", "SBILIFE", "HDFCLIFE",
      "ICICIPRULI", "ICICIGI", "SBICARD", "HDFCAMC", "NAM-INDIA", "UTIAMC", "CAMS", "KFINTECH",
      "CDSL", "BSE", "MCX", "ANGELONE", "MOTILALOFS", "IIFL", "360ONE", "NUVAMA", "CREDITACC",
      "FIVESTAR", "APTUS", "HOMEFIRST", "AAVAS", "CANFINHOME", "PNBHOUSING", "JMFINANCIL",
      "SUNDARMFIN", "CHOLAHLDNG", "PEL", "MFSL", "GICRE", "NIACL", "STARHEALTH", "POLICYBZR",
      "PAYTM", "CRISIL", "ICRA", "CARERATING", "UJJIVANSFB", "EQUITASBNK", "SURYODAY", "FINPIPE"
    ],
  },
  {
    sector: "Information Technology",
    industry: "IT Services & Software",
    baseWeight: 13.8,
    symbols: [
      "TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "LTIM", "PERSISTENT", "COFORGE", "MPHASIS",
      "LTTS", "KPITTECH", "TATAELXSI", "OFSS", "CYIENT", "BSOFT", "SONATSOFTW", "ZENSARTECH",
      "INTELLECT", "NEWGEN", "TANLA", "ROUTE", "MASTEK", "LATENTVIEW", "HAPPIESTMN", "FSL",
      "ECLERX", "RATEGAIN", "AFFLE", "NAUKRI", "INDIAMART", "JUSTDIAL", "INFIBEAM", "MAPMYINDIA",
      "RBLXTECH", "NETWEB", "DATAMATICS", "AXISCADES", "KSOLVES", "TATATECH", "AURIONPRO", "SAKSOFT"
    ],
  },
  {
    sector: "Oil Gas & Consumable Fuels",
    industry: "Energy & Refining",
    baseWeight: 11.4,
    symbols: [
      "RELIANCE", "ONGC", "COALINDIA", "IOC", "BPCL", "HPCL", "GAIL", "IGL", "MGL",
      "GUJGASLTD", "GSPL", "PETRONET", "ATGL", "AEGISLOG", "CASTROLIND", "GULFOILLUB",
      "MRPL", "CHENNPETRO", "OIL", "DEEPINDS", "CONFIPET", "PANAMAPET", "SAVITA"
    ],
  },
  {
    sector: "Fast Moving Consumer Goods",
    industry: "Consumer Staples",
    baseWeight: 8.7,
    symbols: [
      "ITC", "HINDUNILVR", "NESTLEIND", "BRITANNIA", "TATACONSUM", "GODREJCP", "DABUR",
      "MARICO", "COLPAL", "VBL", "UBL", "UNITDSPR", "RADICO", "PGHH", "EMAMILTD", "JYOTHYLAB",
      "BAJAJCON", "GILLETTE", "BIKAJI", "DEVYANI", "SAPPHIRE", "WESTLIFE", "JUBLFOOD", "PATANJALI",
      "AWL", "KRBL", "LTFOODS", "CCL", "BALRAMCHIN", "TRIVENI", "EIDPARRY", "RENUKA",
      "AVANTIFEED", "APEX", "ZAGGLE", "HERITGFOOD", "DODLA", "PARAGMILK", "HATSUN"
    ],
  },
  {
    sector: "Automobile and Auto Components",
    industry: "Automobiles & Ancillaries",
    baseWeight: 7.4,
    symbols: [
      "M&M", "MARUTI", "TATAMOTORS", "BAJAJ-AUTO", "EICHERMOT", "HEROMOTOCO", "TVSMOTOR",
      "ASHOKLEY", "ESCORTS", "FORCEMOT", "OLECTRA", "JBMA", "MOTHERSON", "MSUMI", "BHARATFORG",
      "BOSCHLTD", "MRF", "APOLLOTYRE", "CEATLTD", "BALKRISIND", "JKTYRE", "EXIDEIND", "AMARAJABAT",
      "SUNDRMFAST", "ENDURANCE", "UNO-MINDA", "SONACOMS", "TIINDIA", "SCHAEFFLER", "SKFINDIA",
      "TIMKEN", "CRAFTSMAN", "SUPRAJIT", "GABRIEL", "VARROC", "PRICOLLTD", "FIEMIND", "LUMAXIND"
    ],
  },
  {
    sector: "Healthcare",
    industry: "Pharmaceuticals & Hospitals",
    baseWeight: 5.9,
    symbols: [
      "SUNPHARMA", "CIPLA", "DRREDDY", "DIVISLAB", "APOLLOHOSP", "MAXHEALTH", "FORTIS",
      "MEDANTA", "NH", "KIMS", "RAINBOW", "ASTERDM", "LALPATHLAB", "METROPOLIS", "THYROCARE",
      "TORNTPHARM", "LUPIN", "AUROPHARMA", "ZYDUSLIFE", "ALKEM", "BIOCON", "GLENMARK",
      "LAURUSLABS", "IPCALAB", "ABBOTINDIA", "SANOFI", "GLAXO", "PFIZER", "JBCHEPHARM",
      "GRANULES", "NATCOPHARM", "AJANTPHARM", "ERIS", "MANKIND", "CONCORDBIO", "SYNGENE",
      "SUVENPHAR", "PGHL", "NEULANDLAB", "CAPLIPOINT", "MARKSANS", "APLLTD", "BLISSGVS"
    ],
  },
  {
    sector: "Capital Goods",
    industry: "Engineering & Defence",
    baseWeight: 5.3,
    symbols: [
      "HAL", "BEL", "SIEMENS", "ABB", "CGPOWER", "BHEL", "THERMAX", "CUMMINSIND", "KIRLOSENG",
      "KIRLOSBROS", "ELGIEQUIP", "KEI", "POLYCAB", "HAVELLS", "APARINDS", "RRKABEL", "FINCABLES",
      "TRITURBINE", "TDPS", "CARBORUNIV", "GRINDWELL", "AIAENG", "ELECON", "PRAJIND", "ISGEC",
      "COCHINSHIP", "MAZDOCK", "GRSE", "BEML", "BDL", "DATAPATTNS", "PARAS", "MTARTECH",
      "ASTRAMICRO", "DCXINDIA", "SOLARINDS", "PREMIERENE", "SUZLON", "INOXWIND", "JYOTICNC",
      "KAYNES", "SYRMA", "DIXON", "AMBER", "HONAUT", "3MINDIA", "SCHNEIDER", "TDPOWERSYS"
    ],
  },
  {
    sector: "Metals & Mining",
    industry: "Ferrous & Non-Ferrous",
    baseWeight: 3.6,
    symbols: [
      "TATASTEEL", "JSWSTEEL", "HINDALCO", "VEDL", "JINDALSTEL", "SAIL", "NMDC", "NATIONALUM",
      "HINDCOPPER", "HINDZINC", "JSL", "APLAPOLLO", "RATNAMANI", "WELCORP", "JINDALSAW",
      "MAHASTEEL", "SHYAMMETL", "MOIL", "GMDCLTD", "GRAVITA", "USHAMART", "SARDAEN", "PENIND"
    ],
  },
  {
    sector: "Power",
    industry: "Utilities & Generation",
    baseWeight: 3.4,
    symbols: [
      "NTPC", "POWERGRID", "TATAPOWER", "ADANIGREEN", "ADANIPOWER", "ADANIENSOL", "JSWENERGY",
      "NHPC", "SJVN", "TORNTPOWER", "CESC", "NLCINDIA", "JPPOWER", "RTNPOWER", "IEX", "PTC"
    ],
  },
  {
    sector: "Construction",
    industry: "EPC & Cement",
    baseWeight: 3.1,
    symbols: [
      "LT", "ULTRACEMCO", "GRASIM", "AMBUJACEM", "ACC", "SHREECEM", "DALBHARAT", "RAMCOCEM",
      "JKCEMENT", "JKLAKSHMI", "BIRLACORPN", "INDIACEM", "STARCEMENT", "NUVOCO", "RVNL",
      "IRCON", "NBCC", "NCC", "KPIL", "KEC", "KNRCON", "PNCINFRA", "ASHOKA", "HG",
      "GRINFRA", "DBL", "ENGINERSIN", "RITES", "RAILTEL", "PATELENG", "ITDCEM"
    ],
  },
  {
    sector: "Telecommunication",
    industry: "Telecom & Towers",
    baseWeight: 2.8,
    symbols: [
      "BHARTIARTL", "INDUSINDBK-TOWER", "INDUSTOWER", "IDEA", "TATACOMM", "HFCL", "TEJASNET",
      "ITI", "MTNL", "TTML", "STLTECH", "VINDHYATEL"
    ],
  },
  {
    sector: "Consumer Durables",
    industry: "Appliances & Retail",
    baseWeight: 2.6,
    symbols: [
      "TITAN", "TRENT", "ASIANPAINT", "BERGEPAINT", "KANSAINER", "AKZOINDIA", "INDIGOPNTS",
      "PIDILITIND", "VOLTAS", "BLUESTARCO", "WHIRLPOOL", "CROMPTON", "BAJAJELEC", "ORIENTELEC",
      "VGUARD", "SYMPHONY", "KAJARIACER", "SOMANYCERA", "CERA", "CENTURYPLY", "GREENPANEL",
      "ASTRAL", "SUPREMEIND", "PRINCEPIPE", "APOLLOPIPE", "BATAINDIA", "RELAXO", "METROBRAND",
      "CAMPUS", "MANYAVAR", "PAGEIND", "ABFRL", "RAYMOND", "ETHOS", "KALYANKJIL", "SENCO", "TITAGARH"
    ],
  },
  {
    sector: "Chemicals",
    industry: "Specialty Chemicals & Fertilisers",
    baseWeight: 1.8,
    symbols: [
      "UPL", "PIIND", "SRF", "AARTIIND", "NAVINFLUOR", "FLUOROCHEM", "ATUL", "DEEPAKNTR",
      "DEEPAKFERT", "GNFC", "GSFC", "CHAMBLFERT", "COROMANDEL", "RCF", "FACT", "NFL",
      "TATACHEM", "ALKYLAMINE", "BALAMINES", "CLEAN", "FINEORG", "GALAXYSURF", "VINATIORGA",
      "ROSSARI", "ANURAS", "NEOGEN", "SUDARSCHEM", "SUMICHEM", "BAYERCROP", "RALLIS", "DHANUKA",
      "LINDEINDIA", "SOLAR", "LXCHEM", "JUBLINGREA", "NOCIL", "GHCL", "PCBL", "HEG", "GRAPHITE"
    ],
  },
  {
    sector: "Services",
    industry: "Logistics, Aviation, Hospitality & Commerce",
    baseWeight: 1.7,
    symbols: [
      "ADANIENT", "ADANIPORTS", "INDIGO", "ZOMATO", "SWIGGY", "NYKAA", "DELHIVERY", "BLUEDART",
      "CONCOR", "GESHIP", "SCI", "TCI", "TCIEXP", "VRL", "MAHLOG", "ALLCARGO", "GPPL", "JSWINFRA",
      "INDHOTEL", "EIHOTEL", "CHALET", "LEMONTREE", "JUNIPER", "SAMHI", "MHRIL", "THOMASCOOK",
      "IRCTC", "BLS", "DMART", "VMM", "REDINGTON", "QUESS", "TEAMLEASE", "SIS", "FIRSTSOURCE",
      "APOLLOTR", "GATEWAY"
    ],
  },
  {
    sector: "Realty",
    industry: "Real Estate",
    baseWeight: 1.1,
    symbols: [
      "DLF", "LODHA", "GODREJPROP", "OBEROIRLTY", "PHOENIXLTD", "PRESTIGE", "BRIGADE",
      "SOBHA", "MAHLIFE", "SUNTECK", "KOLTEPATIL", "SIGNATURE", "ANANTRAJ", "DBREALTY"
    ],
  },
  {
    sector: "Textiles & Media",
    industry: "Textiles, Paper & Media",
    baseWeight: 0.9,
    symbols: [
      "KPRMILL", "TRIDENT", "WELSPUNLIV", "VARDHMAN", "ARVIND", "GOKEX", "SPAL", "LUXIND",
      "DOLLAR", "RUPA", "SUNTV", "ZEEL", "PVRINOX", "NETWORK18", "TV18BRDCST", "NAZARA",
      "SAREGAMA", "TIPSINDLTD", "DBCORP", "JAGRAN", "JKPAPER", "WSTCSTPAPR", "TNPL"
    ],
  },
];

// Additional liquid NSE NIFTY 500 constituents to guarantee exact 500-symbol universe capacity
const EXTRA_NIFTY500_SYMBOLS: Array<[string, string, string]> = [
  ["3MINDIA", "Capital Goods", "Diversified"],
  ["AAVAS", "Financial Services", "Housing Finance"],
  ["AEGISVOPAK", "Oil Gas & Consumable Fuels", "Logistics"],
  ["AHLUCONT", "Construction", "Civil Construction"],
  ["ALOKINDS", "Textiles & Media", "Textiles"],
  ["ANANDRATHI", "Financial Services", "Wealth Management"],
  ["ASTRAZEN", "Healthcare", "Pharmaceuticals"],
  ["AZAD", "Capital Goods", "Precision Engineering"],
  ["BALUFORGE", "Automobile and Auto Components", "Forgings"],
  ["BECTORFOOD", "Fast Moving Consumer Goods", "Packaged Foods"],
  ["BHARATRAS", "Chemicals", "Agrochemicals"],
  ["CANTABIL", "Consumer Durables", "Apparel"],
  ["CCL", "Fast Moving Consumer Goods", "Beverages"],
  ["CIGNITITEC", "Information Technology", "QA Services"],
  ["CONCORDBIO", "Healthcare", "Biotech"],
  ["CMSINFO", "Services", "Cash Management"],
  ["DOMS", "Consumer Durables", "Stationery"],
  ["DYNAMATECH", "Capital Goods", "Aerospace"],
  ["EASEMYTRIP", "Services", "Travel"],
  ["ELECTCAST", "Metals & Mining", "Castings"],
  ["EMUDHRA", "Information Technology", "Digital Trust"],
  ["EPIGRAL", "Chemicals", "Chlor-Alkali"],
  ["FEDFINA", "Financial Services", "NBFC"],
  ["FUSION", "Financial Services", "Microfinance"],
  ["GLAND", "Healthcare", "Injectables"],
  ["GODIGIT", "Financial Services", "General Insurance"],
  ["GODREJAGRO", "Fast Moving Consumer Goods", "Agri Business"],
  ["GODREJIND", "Fast Moving Consumer Goods", "Diversified"],
  ["GOKULAGRO", "Fast Moving Consumer Goods", "Edible Oils"],
  ["GREAVESCOT", "Capital Goods", "Engines"],
  ["GUJALKALI", "Chemicals", "Alkali Chemicals"],
  ["HAPPSTMNDS", "Information Technology", "Digital IT"],
  ["HATHWAY", "Textiles & Media", "Cable & Broadband"],
  ["HCG", "Healthcare", "Oncology"],
  ["HEMIPROP", "Realty", "Real Estate"],
  ["HERCULES", "Capital Goods", "Material Handling"],
  ["HGS", "Services", "BPM"],
  ["HIKAL", "Chemicals", "Contract Manufacturing"],
  ["HINDWAREAP", "Consumer Durables", "Sanitaryware"],
  ["HONASA", "Fast Moving Consumer Goods", "Personal Care"],
  ["IFBIND", "Consumer Durables", "Home Appliances"],
  ["IIFLCAPS", "Financial Services", "Broking"],
  ["IMFA", "Metals & Mining", "Ferro Alloys"],
  ["INDIAGLYCO", "Chemicals", "Specialty Chemicals"],
  ["INDIASHLTR", "Financial Services", "Housing Finance"],
  ["INDOCO", "Healthcare", "Pharmaceuticals"],
  ["INOXINDIA", "Capital Goods", "Cryogenic Equipment"],
  ["IONEXCHANG", "Capital Goods", "Water Treatment"],
  ["JAIBALAJI", "Metals & Mining", "Steel"],
  ["JAMNAAUTO", "Automobile and Auto Components", "Leaf Springs"],
  ["JINDALPOLY", "Chemicals", "Packaging Films"],
  ["JKIL", "Construction", "Infrastructure"],
  ["JSFB", "Financial Services", "Small Finance Bank"],
  ["JUBLPHARMA", "Healthcare", "Pharmaceuticals"],
  ["KFINTECH", "Financial Services", "RTA"],
  ["KIRLPNU", "Capital Goods", "Compressors"],
  ["KNRCON", "Construction", "Roads & Highways"],
  ["KPIGREEN", "Power", "Renewable Energy"],
  ["KSB", "Capital Goods", "Pumps & Valves"],
  ["LATENTVIEW", "Information Technology", "Analytics"],
  ["LAXMIMACH", "Capital Goods", "Textile Machinery"],
  ["LINC", "Consumer Durables", "Writing Instruments"],
  ["LLOYDSME", "Metals & Mining", "Sponge Iron"],
  ["LTTS", "Information Technology", "ER&D"],
  ["LUXIND", "Textiles & Media", "Innerwear"],
  ["MAITHANALL", "Metals & Mining", "Ferro Alloys"],
  ["MANINFRA", "Construction", "Port & Realty"],
  ["MARATHON", "Realty", "Real Estate"],
  ["MASTEK", "Information Technology", "IT Services"],
  ["MAXESTATES", "Realty", "Commercial Realty"],
  ["MAYURUNIQ", "Consumer Durables", "Synthetic Leather"],
  ["MEDPLUS", "Healthcare", "Pharmacy Retail"],
  ["MIDHANI", "Metals & Mining", "Special Alloys"],
  ["MINDACORP", "Automobile and Auto Components", "Auto Electronics"],
  ["MMTC", "Services", "Trading"],
  ["MOIL", "Metals & Mining", "Manganese Ore"],
  ["MOLDTKPAC", "Chemicals", "Rigid Packaging"],
  ["MOREPENLAB", "Healthcare", "API & Diagnostics"],
  ["MSTCLTD", "Services", "E-Commerce"],
  ["MTNL", "Telecommunication", "Telecom"],
  ["NAVA", "Power", "Power & Ferro"],
  ["NDTV", "Textiles & Media", "Broadcasting"],
  ["NECLIFE", "Healthcare", "API"],
  ["NELCO", "Telecommunication", "Satcom"],
  ["NETWEB", "Information Technology", "High-End Computing"],
  ["NFL", "Chemicals", "Fertilisers"],
  ["NH", "Healthcare", "Hospitals"],
  ["NIITMTS", "Services", "Managed Training"],
  ["NLCINDIA", "Power", "Lignite & Power"],
  ["NOCIL", "Chemicals", "Rubber Chemicals"],
  ["NRBBEARING", "Automobile and Auto Components", "Bearings"],
  ["NUCLEUS", "Information Technology", "Banking Software"],
  ["OPTIEMUS", "Consumer Durables", "Electronics Mfg"],
  ["ORCHPHARMA", "Healthcare", "Pharmaceuticals"],
  ["ORIENTCEM", "Construction", "Cement"],
  ["PAISALO", "Financial Services", "NBFC"],
  ["PANACEABIO", "Healthcare", "Vaccines"],
  ["PARADEEP", "Chemicals", "Fertilisers"],
  ["PCJEWELLER", "Consumer Durables", "Jewellery"],
  ["PDSL", "Textiles & Media", "Apparel Supply"],
  ["PGEL", "Consumer Durables", "EMS"],
  ["PILANIINVS", "Financial Services", "Holding Company"],
  ["PNBGILTS", "Financial Services", "Primary Dealer"],
  ["POLYMED", "Healthcare", "Medical Devices"],
  ["POWERINDIA", "Capital Goods", "Power Grids"],
  ["PRAKASH", "Metals & Mining", "Steel & Power"],
  ["PRSMJOHNSN", "Construction", "Cement & Tiles"],
  ["PTCIL", "Capital Goods", "Precision Castings"],
  ["PUNJABCHEM", "Chemicals", "Agrochemicals"],
  ["PURVA", "Realty", "Real Estate"],
  ["QUICKHEAL", "Information Technology", "Cybersecurity"],
  ["RAILVIKAS", "Construction", "Rail Infra"],
  ["RAJRATAN", "Automobile and Auto Components", "Bead Wire"],
  ["RAMKY", "Construction", "Infra"],
  ["RBA", "Fast Moving Consumer Goods", "QSR"],
  ["REDTAPE", "Consumer Durables", "Footwear"],
  ["RELIGARE", "Financial Services", "Diversified Finance"],
  ["RELINFRA", "Power", "Utilities"],
  ["REPCOHOME", "Financial Services", "Housing Finance"],
  ["RESPONIND", "Consumer Durables", "Flooring"],
  ["RHIM", "Metals & Mining", "Refractories"],
  ["ROLEXRINGS", "Automobile and Auto Components", "Bearing Rings"],
  ["RPOWER", "Power", "Power Generation"],
  ["RUSHIL", "Consumer Durables", "Laminates"],
  ["SAFARI", "Consumer Durables", "Luggage"],
  ["SAGCEM", "Construction", "Cement"],
  ["SANGHVIMOV", "Capital Goods", "Crane Rental"],
  ["SANSERA", "Automobile and Auto Components", "Precision Auto"],
  ["SARVESHWAR", "Fast Moving Consumer Goods", "Foods"],
  ["SATIN", "Financial Services", "Microfinance"],
  ["SBFC", "Financial Services", "MSME Lending"],
  ["SEQUENT", "Healthcare", "Animal Health"],
  ["SHAILY", "Chemicals", "Precision Plastics"],
  ["SHAKTIPUMP", "Capital Goods", "Solar Pumps"],
  ["SHARDACROP", "Chemicals", "Agrochemicals"],
  ["SHILPAMED", "Healthcare", "Oncology API"],
  ["SHOPERSTOP", "Consumer Durables", "Department Stores"],
  ["SHRIPISTON", "Automobile and Auto Components", "Pistons"],
  ["SIYSIL", "Textiles & Media", "Suiting Fabrics"],
  ["SKIPPER", "Capital Goods", "Transmission Towers"],
  ["SMSPHARMA", "Healthcare", "API"],
  ["SOLARA", "Healthcare", "API"],
  ["SOMANYCERA", "Consumer Durables", "Ceramics"],
  ["SPANDANA", "Financial Services", "Microfinance"],
  ["SPARC", "Healthcare", "Pharma R&D"],
  ["SPCENET", "Information Technology", "Commodities IT"],
  ["SRF", "Chemicals", "Specialty Chemicals"],
  ["STOVEKRAFT", "Consumer Durables", "Kitchen Appliances"],
  ["SUBROS", "Automobile and Auto Components", "Thermal Products"],
  ["SUNFLAG", "Metals & Mining", "Alloy Steel"],
  ["SUPRIYA", "Healthcare", "API"],
  ["SURYAROSNI", "Metals & Mining", "Pipes & Lighting"],
  ["SWSOLAR", "Power", "Solar EPC"],
  ["SYMPHONY", "Consumer Durables", "Air Coolers"],
  ["TAJGVK", "Services", "Hotels"],
  ["TARSONS", "Healthcare", "Labware"],
  ["TATAINVEST", "Financial Services", "Investment Holding"],
  ["TATAMETALI", "Metals & Mining", "Pig Iron"],
  ["TATASTLBSL", "Metals & Mining", "Steel"],
  ["TBZ", "Consumer Durables", "Jewellery"],
  ["TECHNOE", "Capital Goods", "Power EPC"],
  ["TEXRAIL", "Capital Goods", "Railway Wagons"],
  ["THANGAMAYL", "Consumer Durables", "Jewellery"],
  ["THERMAX", "Capital Goods", "Energy & Env"],
  ["THOMASCOOK", "Services", "Travel & Forex"],
  ["TIMETECHNO", "Chemicals", "Industrial Packaging"],
  ["TMB", "Financial Services", "Banking"],
  ["TRANSRAILL", "Capital Goods", "T&D"],
  ["TRIL", "Capital Goods", "Transformers"],
  ["TTKPRESTIG", "Consumer Durables", "Kitchen Appliances"],
  ["TVTODAY", "Textiles & Media", "News Media"],
  ["UJJIVAN", "Financial Services", "Microfinance"],
  ["UNIPARTS", "Automobile and Auto Components", "Precision Systems"],
  ["UNOMINDA", "Automobile and Auto Components", "Auto Components"],
  ["UTKARSHBNK", "Financial Services", "Small Finance Bank"],
  ["VAIBHAVGBL", "Consumer Durables", "Jewellery E-tail"],
  ["VAKRANGEE", "Services", "Assisted E-Commerce"],
  ["VALIANTORG", "Chemicals", "Specialty Chemicals"],
  ["VARROC", "Automobile and Auto Components", "Auto Lighting"],
  ["VENKEYS", "Fast Moving Consumer Goods", "Poultry"],
  ["VESUVIUS", "Metals & Mining", "Refractories"],
  ["VGUARD", "Consumer Durables", "Electricals"],
  ["VIJAYA", "Healthcare", "Diagnostics"],
  ["VIPIND", "Consumer Durables", "Luggage"],
  ["VMART", "Consumer Durables", "Value Retail"],
  ["VOLTAMP", "Capital Goods", "Transformers"],
  ["VRLLOG", "Services", "Logistics"],
  ["VSTIND", "Fast Moving Consumer Goods", "Tobacco"],
  ["WABAG", "Capital Goods", "Water Infra"],
  ["WELENT", "Construction", "Infra"],
  ["WELSPUNIND", "Textiles & Media", "Home Textiles"],
  ["WOCKPHARMA", "Healthcare", "Pharmaceuticals"],
  ["WONDERLA", "Services", "Amusement Parks"],
  ["XPROINDIA", "Chemicals", "Polymer Processing"],
  ["YATHARTH", "Healthcare", "Hospitals"],
  ["ZENTEC", "Capital Goods", "Defence Simulation"],
  ["ZFCVINDIA", "Automobile and Auto Components", "Braking Systems"],
  ["ZODIAC", "Textiles & Media", "Apparel"],
  ["ZUARI", "Chemicals", "Fertilisers"],
];

export function buildDefaultNifty500Universe(nowIso = new Date().toISOString()): Nifty500MemberRecord[] {
  const seen = new Set<string>();
  const records: Nifty500MemberRecord[] = [];
  const effectiveDate = nowIso.slice(0, 10);

  for (const group of SECTOR_WEIGHT_PRESETS) {
    const cleanSyms = group.symbols.filter((s) => !s.includes("TOWER") || s === "INDUSTOWER");
    const perStockWeight = round2(group.baseWeight / Math.max(1, cleanSyms.length));
    for (const rawSym of cleanSyms) {
      const sym = rawSym.trim().toUpperCase();
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      records.push({
        index_id: "NIFTY_500",
        nse_symbol: sym,
        instrument: `${sym}-EQ`,
        exchange_token: null,
        company_name: sym,
        isin: null,
        sector: group.sector,
        industry: group.industry,
        index_weight: perStockWeight,
        weight_source: "PROXY",
        membership_effective_date: effectiveDate,
        addition_date: effectiveDate,
        removal_date: null,
        instrument_status: "ACTIVE",
        source: "BUNDLED_NSE_NIFTY500_UNIVERSE_PROXY_WEIGHTS",
        source_timestamp: nowIso,
      });
    }
  }

  for (const [rawSym, sector, industry] of EXTRA_NIFTY500_SYMBOLS) {
    if (records.length >= 500) break;
    const sym = rawSym.trim().toUpperCase();
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    records.push({
      index_id: "NIFTY_500",
      nse_symbol: sym,
      instrument: `${sym}-EQ`,
      exchange_token: null,
      company_name: sym,
      isin: null,
      sector,
      industry,
      index_weight: 0.05,
      weight_source: "PROXY",
      membership_effective_date: effectiveDate,
      addition_date: effectiveDate,
      removal_date: null,
      instrument_status: "ACTIVE",
      source: "BUNDLED_NSE_NIFTY500_UNIVERSE_PROXY_WEIGHTS",
      source_timestamp: nowIso,
    });
  }

  return records.slice(0, 500);
}

export function isVerifiedOfficialNiftySource(
  sourceStr?: string | null,
  officialVerifiedFlag?: unknown
): boolean {
  if (officialVerifiedFlag === true) return true;
  if (!sourceStr || typeof sourceStr !== "string") return false;
  const s = sourceStr.trim().toUpperCase();
  if (!s) return false;
  if (/PROXY|BUNDLED|UNVERIFIED|SYNTHETIC|ESTIMATED/.test(s)) return false;
  return /^(NSE|NIFTY_INDICES|OFFICIAL_NSE|NSE_INDICES)/.test(s) || /NSE.*OFFICIAL|OFFICIAL.*NSE|NIFTY_INDICES_CONSTITUENT/.test(s);
}

export function normalizeNifty500Member(
  raw: Record<string, unknown>,
  idx = 0,
  options?: { source?: string; sourceTimestamp?: string; officialVerified?: boolean }
): Nifty500MemberRecord {
  const nowIso = new Date().toISOString();
  const sym = String(raw.nse_symbol ?? raw.symbol ?? `SYM${idx + 1}`).trim().toUpperCase();
  const rawWeightCandidate =
    typeof raw.index_weight === "number"
      ? raw.index_weight
      : typeof raw.index_weight_pct === "number"
      ? raw.index_weight_pct
      : null;
  const validWeight =
    rawWeightCandidate != null && Number.isFinite(rawWeightCandidate) && rawWeightCandidate > 0 && rawWeightCandidate <= 100
      ? round2(rawWeightCandidate)
      : null;
  const sourceStr = String(raw.source || options?.source || "USER_IMPORTED_NIFTY500");
  const weightSourceRaw = String(raw.weight_source || "").trim().toUpperCase();
  const officialVerified = isVerifiedOfficialNiftySource(
    sourceStr,
    raw.official_verified ?? options?.officialVerified
  );

  // Never allow a numeric weight without explicit verified OFFICIAL provenance to become OFFICIAL
  let weight_source: Nifty500MemberRecord["weight_source"] = "UNKNOWN";
  if (validWeight != null) {
    if (weightSourceRaw === "PROXY" || /PROXY|BUNDLED/i.test(sourceStr)) {
      weight_source = "PROXY";
    } else if (weightSourceRaw === "OFFICIAL" && officialVerified) {
      weight_source = "OFFICIAL";
    } else {
      weight_source = "UNKNOWN";
    }
  }

  const statusRaw = String(raw.instrument_status || "ACTIVE").toUpperCase();
  const instrument_status: Nifty500MemberRecord["instrument_status"] =
    statusRaw === "REMOVED" ? "REMOVED" : statusRaw === "SUSPENDED" ? "SUSPENDED" : "ACTIVE";
  const sourceTs = String(raw.source_timestamp || options?.sourceTimestamp || nowIso);
  return {
    index_id: String(raw.index_id || "NIFTY_500"),
    nse_symbol: sym,
    instrument: String(raw.instrument || `${sym}-EQ`).toUpperCase(),
    exchange_token:
      typeof raw.exchange_token === "string"
        ? raw.exchange_token
        : typeof raw.smartapi_token === "string"
        ? raw.smartapi_token
        : null,
    company_name: String(raw.company_name || sym),
    isin: typeof raw.isin === "string" ? raw.isin : null,
    sector: String(raw.sector || "UNCLASSIFIED"),
    industry: String(raw.industry || "General"),
    index_weight: validWeight,
    weight_source,
    membership_effective_date: String(raw.membership_effective_date || sourceTs.slice(0, 10) || nowIso.slice(0, 10)),
    addition_date: typeof raw.addition_date === "string" ? raw.addition_date : null,
    removal_date: typeof raw.removal_date === "string" ? raw.removal_date : null,
    instrument_status,
    source: sourceStr,
    source_timestamp: sourceTs,
  };
}

export function validateAndNormalizeNifty500Members(
  rawMembers: Array<Record<string, unknown>>,
  meta?: {
    version?: string;
    source?: string;
    source_timestamp?: string;
    imported_at?: string;
    official_verified?: boolean;
    nowMs?: number;
  }
): {
  members: Nifty500MemberRecord[];
  validation: Nifty500UniverseValidation;
} {
  const nowMs = meta?.nowMs ?? Date.now();
  const importedAt = meta?.imported_at || new Date(nowMs).toISOString();
  const sourceStr = meta?.source || "USER_IMPORTED_NIFTY500";
  const sourceTs = meta?.source_timestamp || null;
  const warnings: string[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];
  let invalidWeightsCount = 0;
  const members: Nifty500MemberRecord[] = [];

  for (let i = 0; i < rawMembers.length; i++) {
    const raw = rawMembers[i];
    if (!raw || typeof raw !== "object") continue;
    const symRaw = String(raw.nse_symbol ?? raw.symbol ?? "").trim().toUpperCase();
    if (!symRaw) continue;
    if (seen.has(symRaw)) {
      duplicates.push(symRaw);
      continue;
    }
    seen.add(symRaw);

    const rawW =
      raw.index_weight !== undefined
        ? raw.index_weight
        : raw.index_weight_pct !== undefined
        ? raw.index_weight_pct
        : undefined;
    if (rawW !== undefined && rawW !== null) {
      const nW = Number(rawW);
      if (!Number.isFinite(nW) || nW <= 0 || nW > 100) {
        invalidWeightsCount++;
      }
    }

    members.push(
      normalizeNifty500Member(raw, i, {
        source: sourceStr,
        sourceTimestamp: sourceTs ?? importedAt,
        officialVerified: meta?.official_verified,
      })
    );
  }

  if (duplicates.length) {
    warnings.push(`Removed ${duplicates.length} duplicate symbol(s): ${duplicates.slice(0, 8).join(", ")}`);
  }
  if (invalidWeightsCount > 0) {
    warnings.push(`Cleared ${invalidWeightsCount} negative/invalid constituent weight(s) to null/UNKNOWN`);
  }

  const activeWeighted = members.filter(
    (m) => m.instrument_status === "ACTIVE" && typeof m.index_weight === "number" && m.index_weight > 0
  );
  const totalWeightSum = activeWeighted.length
    ? round2(activeWeighted.reduce((acc, m) => acc + (m.index_weight || 0), 0))
    : null;
  const weightSumValid =
    totalWeightSum === null ? false : totalWeightSum >= 85 && totalWeightSum <= 105;
  if (totalWeightSum !== null && !weightSumValid) {
    warnings.push(`Total universe weight sum (${totalWeightSum}%) outside expected [85%, 105%] range`);
  }

  const effDate = members[0]?.membership_effective_date || (sourceTs ? sourceTs.slice(0, 10) : null);
  const refIso = sourceTs || members[0]?.source_timestamp || null;
  const refMs = refIso ? Date.parse(refIso) : NaN;
  const staleConstituentFile =
    !Number.isFinite(refMs) || nowMs - refMs > 90 * 86_400_000;
  if (staleConstituentFile) {
    warnings.push("Constituent universe timestamp is missing or >90 days old (STALE)");
  }

  const allOfficialTagged =
    activeWeighted.length > 0 && activeWeighted.every((m) => m.weight_source === "OFFICIAL");
  let officialSourceVerified =
    allOfficialTagged &&
    isVerifiedOfficialNiftySource(sourceStr, meta?.official_verified) &&
    weightSumValid &&
    !staleConstituentFile &&
    invalidWeightsCount === 0;

  // If weights claim OFFICIAL in an unverified/invalid/stale batch, downgrade them cleanly so OFFICIAL is never misrepresented
  if (allOfficialTagged && !officialSourceVerified) {
    for (const m of members) {
      if (m.weight_source === "OFFICIAL") {
        m.weight_source = /PROXY|BUNDLED/i.test(sourceStr) ? "PROXY" : "UNKNOWN";
      }
    }
    warnings.push("OFFICIAL weight claim rejected/downgraded due to failed source, sum, weight, or freshness verification");
  }

  const canonical = JSON.stringify({
    version: meta?.version || "unversioned",
    source: sourceStr,
    source_timestamp: refIso,
    members: members.map((m) => [m.nse_symbol, m.sector, m.index_weight, m.weight_source, m.instrument_status]),
  });
  const checksum = crypto.createHash("sha256").update(canonical).digest("hex");

  return {
    members,
    validation: {
      official_source_verified: officialSourceVerified,
      duplicate_symbols_count: duplicates.length,
      duplicate_symbols: duplicates.slice(0, 25),
      invalid_weights_count: invalidWeightsCount,
      total_weight_sum: totalWeightSum,
      weight_sum_valid: weightSumValid,
      stale_constituent_file: staleConstituentFile,
      source_timestamp: refIso,
      imported_at: importedAt,
      effective_date: effDate,
      checksum_sha256: checksum,
      warnings,
    },
  };
}

export function loadConfiguredNifty500Universe(
  rootDir: string,
  configFile?: string | null
): {
  members: Nifty500MemberRecord[];
  source: string;
  weight_disclosure: string;
  version: string;
  validation: Nifty500UniverseValidation;
} {
  const candidatePaths = [
    configFile ? path.resolve(rootDir, configFile) : null,
    path.join(rootDir, "config", "nifty500_universe.json"),
  ].filter((p): p is string => Boolean(p));

  for (const filePath of candidatePaths) {
    try {
      if (filePath.endsWith(".example.json")) continue;
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as {
        version?: string;
        source?: string;
        source_timestamp?: string;
        official_verified?: boolean;
        members?: Array<Record<string, unknown>>;
      };
      if (Array.isArray(raw.members) && raw.members.length > 0) {
        const stat = fs.statSync(filePath);
        const fileSource = raw.source || path.basename(filePath);
        const sourceTs = raw.source_timestamp || stat.mtime.toISOString();
        const { members, validation } = validateAndNormalizeNifty500Members(raw.members, {
          version: raw.version || "official-1.0.0",
          source: fileSource,
          source_timestamp: sourceTs,
          imported_at: new Date().toISOString(),
          official_verified: raw.official_verified,
        });
        const hasProxy = members.some((m) => m.weight_source === "PROXY");
        const hasUnknown = members.some((m) => m.weight_source === "UNKNOWN");
        return {
          members,
          source: fileSource,
          weight_disclosure: validation.official_source_verified
            ? `Verified OFFICIAL NSE constituent weights active (sum=${validation.total_weight_sum ?? "--"}%).`
            : hasProxy
            ? "PROXY weights active; replace with official NSE constituent weights file for exact index weighting."
            : hasUnknown
            ? "Constituent weight provenance is UNKNOWN or unverified; weighted breadth cannot be treated as official."
            : "Configured universe loaded.",
          version: raw.version || "configured-1.0.0",
          validation,
        };
      }
    } catch {
      // fall through to bundled universe
    }
  }

  const nowIso = new Date().toISOString();
  const bundled = buildDefaultNifty500Universe(nowIso);
  const checksum = crypto
    .createHash("sha256")
    .update(JSON.stringify(bundled.map((m) => [m.nse_symbol, m.index_weight, m.weight_source])))
    .digest("hex");
  const totalWeight = round2(bundled.reduce((acc, m) => acc + (m.index_weight || 0), 0));
  return {
    members: bundled,
    source: "BUNDLED_NIFTY_500_UNIVERSE",
    weight_disclosure: "PROXY weights active (approximate sector-normalized weights) until official NSE NIFTY 500 weight file is imported.",
    version: "2026.12-bundled-500",
    validation: {
      official_source_verified: false,
      duplicate_symbols_count: 0,
      duplicate_symbols: [],
      invalid_weights_count: 0,
      total_weight_sum: totalWeight,
      weight_sum_valid: totalWeight >= 85 && totalWeight <= 105,
      stale_constituent_file: false,
      source_timestamp: nowIso,
      imported_at: nowIso,
      effective_date: nowIso.slice(0, 10),
      checksum_sha256: checksum,
      warnings: ["Using bundled NIFTY 500 PROXY weights until an official NSE constituent file is imported."],
    },
  };
}

export function buildNifty500CoverageAndBreadth(params: {
  members: Nifty500MemberRecord[];
  universeVersion: string;
  universeSource: string;
  weightDisclosure: string;
  validation?: Nifty500UniverseValidation;
  liveLatest: Array<Record<string, unknown>>;
  mtfHistory: Record<string, Record<string, RawRow[]>>;
  instrumentTokensByInstrument: Map<string, string>;
  subscriptionCoverage: SubscriptionCoverageSummary;
  staleAfterSeconds: number;
  nowMs?: number;
}): {
  snapshots: Nifty500StockCoverageSnapshot[];
  report: Nifty500UniverseBreadthReport;
} {
  const nowMs = params.nowMs ?? Date.now();
  const liveByInst = new Map<string, Record<string, unknown>>();
  for (const q of params.liveLatest) {
    if (q.asset_class === "EQUITY" && typeof q.instrument === "string") {
      liveByInst.set(q.instrument, q);
    }
  }

  const snapshots: Nifty500StockCoverageSnapshot[] = [];
  let resolvedTokens = 0;
  let missingTokens = 0;
  let liveFreshCount = 0;
  let historicalCount = 0;
  let staleCount = 0;
  let unknownCount = 0;
  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  let newHighs = 0;
  let newLows = 0;
  let weightedSum = 0;
  let weightedPos = 0;
  let officialMembersCount = 0;
  let proxyMembersCount = 0;
  let unknownWeightMembersCount = 0;
  let lowVol = 0;
  let normVol = 0;
  let highVol = 0;
  let unknownVol = 0;
  let totalDayVolObserved = 0;
  let activeVolumeMembers = 0;

  const sectorBuckets = new Map<
    string,
    {
      total: number;
      observed: number;
      unknown: number;
      adv: number;
      dec: number;
      unch: number;
      wSum: number;
      wAdv: number;
      chgSum: number;
      contribSum: number;
      officialCount: number;
      proxyCount: number;
      unknownWeightCount: number;
    }
  >();

  for (const m of params.members) {
    const token = m.exchange_token || params.instrumentTokensByInstrument.get(m.instrument) || null;
    if (token) resolvedTokens++;
    else missingTokens++;

    if (m.weight_source === "OFFICIAL") officialMembersCount++;
    else if (m.weight_source === "PROXY") proxyMembersCount++;
    else unknownWeightMembersCount++;

    const liveQ = liveByInst.get(m.instrument);
    const histMap = params.mtfHistory[m.instrument] || {};
    const availableTfs = (Object.keys(histMap) as TimeframeKey[]).filter((tf) => (histMap[tf]?.length || 0) > 0);
    const bars5m = histMap["5m"] || [];
    const bars1d = histMap["1D"] || [];
    const last5 = bars5m.length ? bars5m[bars5m.length - 1] : null;
    const last1d = bars1d.length ? bars1d[bars1d.length - 1] : null;
    const prev1d = bars1d.length >= 2 ? bars1d[bars1d.length - 2] : null;

    const liveTs = liveQ ? String(liveQ.receive_time || liveQ.timestamp || "") : "";
    const liveMs = liveTs ? Date.parse(liveTs) : NaN;
    let quoteFreshness: PerInstrumentFreshnessState = "UNAVAILABLE";
    if (liveQ && Number.isFinite(liveMs)) {
      const age = Math.max(0, Math.round((nowMs - liveMs) / 1000));
      quoteFreshness = age <= params.staleAfterSeconds ? "LIVE_FRESH" : "LIVE_STALE";
    } else if (bars5m.length > 0 || bars1d.length > 0) {
      quoteFreshness = "HISTORICAL_RESEARCH";
    }

    if (quoteFreshness === "LIVE_FRESH") liveFreshCount++;
    else if (quoteFreshness === "LIVE_STALE") staleCount++;
    else if (quoteFreshness === "HISTORICAL_RESEARCH") historicalCount++;
    else unknownCount++;

    const ltp =
      liveQ?.last_price != null && Number.isFinite(Number(liveQ.last_price))
        ? round2(Number(liveQ.last_price))
        : last5?.close != null
        ? round2(last5.close)
        : last1d?.close != null
        ? round2(last1d.close)
        : null;
    const prevClose = prev1d?.close != null ? round2(prev1d.close) : null;
    const dayOpen = bars5m.length ? bars5m[0].open ?? bars5m[0].close : last1d?.open ?? null;
    const refClose = prevClose ?? (dayOpen != null ? round2(dayOpen) : null);
    const changePct =
      ltp != null && refClose != null && refClose > 0
        ? round2(((ltp - refClose) / refClose) * 100)
        : null;

    const volume =
      liveQ?.volume != null && Number.isFinite(Number(liveQ.volume))
        ? Number(liveQ.volume)
        : last5?.volume != null
        ? Number(last5.volume)
        : last1d?.volume != null
        ? Number(last1d.volume)
        : null;

    if (volume != null && volume > 0) {
      totalDayVolObserved += volume;
      activeVolumeMembers++;
    }

    let isNewHigh = false;
    let isNewLow = false;
    if (bars1d.length >= 10 && ltp != null) {
      const look = bars1d.slice(-252);
      const maxHi = Math.max(...look.map((b) => b.high ?? b.close));
      const minLo = Math.min(...look.map((b) => b.low ?? b.close));
      if (ltp >= maxHi) {
        isNewHigh = true;
        newHighs++;
      }
      if (ltp <= minLo) {
        isNewLow = true;
        newLows++;
      }
    }

    let structureBias: Nifty500StockCoverageSnapshot["structure_bias"] = "UNKNOWN";
    if (changePct != null) {
      if (changePct > 0.1) {
        advances++;
        structureBias = "BULLISH";
      } else if (changePct < -0.1) {
        declines++;
        structureBias = "BEARISH";
      } else {
        unchanged++;
        structureBias = "NEUTRAL";
      }
    }

    // Volatility bucket via recent 5m/1D range %
    const refBars = bars5m.length >= 10 ? bars5m.slice(-14) : bars1d.slice(-14);
    if (refBars.length >= 5 && ltp != null && ltp > 0) {
      const avgRangePct =
        (refBars.reduce((acc, b) => acc + ((b.high ?? b.close) - (b.low ?? b.close)), 0) / refBars.length / ltp) * 100;
      if (avgRangePct < 0.25) lowVol++;
      else if (avgRangePct > 0.9) highVol++;
      else normVol++;
    } else {
      unknownVol++;
    }

    const w = typeof m.index_weight === "number" && m.index_weight > 0 ? m.index_weight : 0;
    if (changePct != null && w > 0) {
      weightedSum += w;
      if (changePct > 0.1) weightedPos += w;
    }

    const sb = sectorBuckets.get(m.sector) || {
      total: 0,
      observed: 0,
      unknown: 0,
      adv: 0,
      dec: 0,
      unch: 0,
      wSum: 0,
      wAdv: 0,
      chgSum: 0,
      contribSum: 0,
      officialCount: 0,
      proxyCount: 0,
      unknownWeightCount: 0,
    };
    sb.total++;
    if (m.weight_source === "OFFICIAL") sb.officialCount++;
    else if (m.weight_source === "PROXY") sb.proxyCount++;
    else sb.unknownWeightCount++;
    if (changePct != null) {
      sb.observed++;
      sb.chgSum += changePct;
      if (w > 0) {
        sb.wSum += w;
        sb.contribSum += (w * changePct) / 100;
      }
      if (changePct > 0.1) {
        sb.adv++;
        if (w > 0) sb.wAdv += w;
      } else if (changePct < -0.1) {
        sb.dec++;
      } else {
        sb.unch++;
      }
    } else {
      sb.unknown++;
    }
    sectorBuckets.set(m.sector, sb);

    snapshots.push({
      nse_symbol: m.nse_symbol,
      instrument: m.instrument,
      exchange_token: token,
      company_name: m.company_name,
      sector: m.sector,
      industry: m.industry,
      index_weight: m.index_weight,
      weight_source: m.weight_source,
      instrument_status: m.instrument_status,
      ltp,
      open: last5?.open ?? last1d?.open ?? null,
      high: last5?.high ?? last1d?.high ?? null,
      low: last5?.low ?? last1d?.low ?? null,
      prev_close: prevClose,
      change_pct: changePct,
      volume,
      oi: null,
      bid: liveQ?.bid != null ? Number(liveQ.bid) : null,
      ask: liveQ?.ask != null ? Number(liveQ.ask) : null,
      depth_available: false, // NSE Equity depth not claimed unless Mode 3 depth explicitly supported
      quote_freshness: quoteFreshness,
      last_event_timestamp: liveTs || last5?.timestamp || last1d?.timestamp || null,
      history_available: availableTfs.length > 0,
      history_timeframes: availableTfs,
      feed_quality:
        quoteFreshness === "LIVE_FRESH" || quoteFreshness === "HISTORICAL_RESEARCH"
          ? "HEALTHY"
          : quoteFreshness === "LIVE_STALE"
          ? "DEGRADED"
          : "UNKNOWN",
      structure_bias: structureBias,
      liquidity_note: availableTfs.length > 0 ? `${bars5m.length} 5m / ${bars1d.length} 1D bars` : null,
      new_52w_or_session_high: isNewHigh,
      new_52w_or_session_low: isNewLow,
    });
  }

  const observedTotal = advances + declines + unchanged;
  const unweightedBreadthPct = observedTotal > 0 ? round2((advances / observedTotal) * 100) : null;
  const topWeightSource: Nifty500UniverseBreadthReport["weight_source"] =
    officialMembersCount > 0 && proxyMembersCount === 0 && unknownWeightMembersCount === 0
      ? "OFFICIAL"
      : proxyMembersCount > 0 && officialMembersCount === 0 && unknownWeightMembersCount === 0
      ? "PROXY"
      : officialMembersCount > 0 && (proxyMembersCount > 0 || unknownWeightMembersCount > 0)
      ? "MIXED"
      : proxyMembersCount > 0
      ? "PROXY"
      : "UNKNOWN";
  const weightedBreadthPct =
    topWeightSource !== "UNKNOWN" && weightedSum > 0
      ? round2((weightedPos / weightedSum) * 100)
      : null;
  const weightedBreadthLabel =
    topWeightSource === "OFFICIAL"
      ? "OFFICIAL WEIGHTED BREADTH"
      : topWeightSource === "PROXY"
      ? "PROXY WEIGHTED BREADTH (UNOFFICIAL)"
      : topWeightSource === "MIXED"
      ? "MIXED/PROXY WEIGHTED BREADTH (UNOFFICIAL)"
      : "WEIGHTED BREADTH UNKNOWN (UNVERIFIED WEIGHT PROVENANCE)";
  const univAvgChg = observedTotal > 0
    ? Array.from(sectorBuckets.values()).reduce((a, b) => a + b.chgSum, 0) / observedTotal
    : null;

  const sectors: Nifty500SectorBreadth[] = Array.from(sectorBuckets.entries())
    .map(([sector, b]) => {
      const obs = b.adv + b.dec + b.unch;
      const avgChg = obs > 0 ? round2(b.chgSum / obs) : null;
      const secWeightSource: "OFFICIAL" | "PROXY" | "UNKNOWN" =
        b.officialCount === b.total && b.total > 0
          ? "OFFICIAL"
          : b.proxyCount > 0
          ? "PROXY"
          : "UNKNOWN";
      return {
        sector,
        total_members: b.total,
        observed_members: b.observed,
        unknown_members: b.unknown,
        advances: b.adv,
        declines: b.dec,
        unchanged: b.unch,
        weighted_breadth_pct:
          secWeightSource !== "UNKNOWN" && b.wSum > 0 ? round2((b.wAdv / b.wSum) * 100) : null,
        unweighted_breadth_pct: obs > 0 ? round2((b.adv / obs) * 100) : null,
        avg_change_pct: avgChg,
        sector_contribution_pct:
          secWeightSource !== "UNKNOWN" && b.observed > 0 ? round2(b.contribSum) : null,
        relative_strength_vs_universe: avgChg != null && univAvgChg != null ? round2(avgChg - univAvgChg) : null,
        weight_source: secWeightSource,
      };
    })
    .sort((a, b) => b.total_members - a.total_members);

  const report: Nifty500UniverseBreadthReport = {
    generated_at: new Date(nowMs).toISOString(),
    index_id: "NIFTY_500",
    universe_version: params.universeVersion,
    source: params.universeSource,
    weight_source: topWeightSource,
    weighted_breadth_label: weightedBreadthLabel,
    weight_disclosure: params.weightDisclosure,
    configured_members: params.members.length,
    total_members: params.members.length,
    active_members: params.members.filter((m) => m.instrument_status === "ACTIVE").length,
    resolved_tokens: resolvedTokens,
    missing_tokens: missingTokens,
    live_fresh_count: liveFreshCount,
    historical_count: historicalCount,
    stale_count: staleCount,
    evaluated_count: observedTotal,
    unknown_count: unknownCount,
    advances,
    declines,
    unchanged,
    weighted_breadth_pct: weightedBreadthPct,
    unweighted_breadth_pct: unweightedBreadthPct,
    volume_participation_pct:
      params.members.length > 0 && activeVolumeMembers > 0
        ? round2((activeVolumeMembers / params.members.length) * 100)
        : null,
    volatility_distribution: {
      low_vol_count: lowVol,
      normal_vol_count: normVol,
      high_vol_count: highVol,
      unknown_count: unknownVol,
    },
    new_highs: newHighs,
    new_lows: newLows,
    sectors,
    subscription_coverage: params.subscriptionCoverage,
    validation: params.validation,
  };

  return { snapshots, report };
}
