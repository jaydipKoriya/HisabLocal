import type { Category, MerchantRule } from "../types";

export const DEFAULT_CATEGORIES: Category[] = [
  { id: "food", name: "Food & Dining", type: "expense", hint: "Restaurants, cafes, food delivery, bakeries, tea stalls", icon: "utensils", isDefault: true },
  { id: "groceries", name: "Groceries", type: "expense", hint: "Supermarkets, kirana stores, vegetables, dairy, quick-commerce groceries", icon: "shopping-basket", isDefault: true },
  { id: "shopping", name: "Shopping", type: "expense", hint: "Online retail, electronics, apparel, home goods, personal care", icon: "shopping-bag", isDefault: true },
  { id: "transport", name: "Transport", type: "expense", hint: "Cabs, autos, metro, fuel stations, tolls, vehicle parking", icon: "car", isDefault: true },
  { id: "utilities", name: "Bills & Utilities", type: "expense", hint: "Electricity, water, gas, mobile recharge, broadband, DTH, EMI/NACH", icon: "zap", isDefault: true },
  { id: "entertainment", name: "Entertainment", type: "expense", hint: "OTT streaming, movies, concerts, gaming, music subscriptions", icon: "film", isDefault: true },
  { id: "healthcare", name: "Healthcare", type: "expense", hint: "Pharmacies, medical stores, clinics, hospitals, lab diagnostics", icon: "heart-pulse", isDefault: true },
  { id: "education", name: "Education", type: "expense", hint: "Tuition, courses, books, exam fees, stationery", icon: "graduation-cap", isDefault: true },
  { id: "travel", name: "Travel", type: "expense", hint: "Flights, trains, buses, hotels, travel bookings", icon: "plane", isDefault: true },
  { id: "rent", name: "Rent", type: "expense", hint: "House rent, society maintenance, PG/hostel rent", icon: "home", isDefault: true },
  { id: "investments", name: "Investments", type: "expense", hint: "Mutual funds, SIP, stocks, PPF, NPS, gold savings", icon: "trending-up", isDefault: true },
  { id: "financial_charges", name: "Financial Charges", type: "expense", hint: "Bank fees, GST, annual card fee, SMS/ATM charges, late fees", icon: "percent", isDefault: true },
  { id: "other", name: "Other", type: "expense", hint: "Uncertain or miscellaneous expenses that do not fit elsewhere", icon: "circle-dot", isDefault: true },
  { id: "uncategorized", name: "Uncategorized", type: "expense", hint: "Transactions awaiting categorization", icon: "help-circle", isDefault: true, isSystem: true },
  { id: "personal_transfer", name: "Personal Transfer", type: "expense", hint: "Transfers to people or own accounts until tagged", icon: "arrow-left-right", isDefault: true, isSystem: true },
  { id: "salary", name: "Salary", type: "income", hint: "Monthly employer salary, payroll, bonus", icon: "briefcase", isDefault: true },
  { id: "freelance", name: "Freelance", type: "income", hint: "Consulting, client invoices, contract income", icon: "laptop", isDefault: true },
  { id: "interest", name: "Interest", type: "income", hint: "Savings bank interest, FD interest", icon: "landmark", isDefault: true },
  { id: "refund", name: "Refund", type: "income", hint: "Merchant refunds, order cancellations, chargebacks, cashback", icon: "rotate-ccw", isDefault: true },
  { id: "other_income", name: "Other Income", type: "income", hint: "Dividends, gifts, or other miscellaneous credits", icon: "wallet", isDefault: true },
];

export const DEFAULT_MERCHANT_SEED: Array<{
  pattern: string;
  merchantName: string;
  categoryId: string;
  matchType?: "exact" | "contains" | "regex";
}> = [
  // Food & Dining
  { pattern: "SWIGGY", merchantName: "Swiggy", categoryId: "food" },
  { pattern: "ZOMATO", merchantName: "Zomato", categoryId: "food" },
  { pattern: "STARBUCKS", merchantName: "Starbucks", categoryId: "food" },
  { pattern: "DOMINOS", merchantName: "Domino's Pizza", categoryId: "food" },
  { pattern: "MCDONALDS", merchantName: "McDonald's", categoryId: "food" },
  { pattern: "KFC", merchantName: "KFC", categoryId: "food" },
  { pattern: "CHAI POINT", merchantName: "Chai Point", categoryId: "food" },
  { pattern: "HALDIRAM", merchantName: "Haldiram's", categoryId: "food" },
  { pattern: "BARBEQUE", merchantName: "Barbeque Nation", categoryId: "food" },
  { pattern: "CAFE COFFEE DAY", merchantName: "Cafe Coffee Day", categoryId: "food" },
  // Groceries
  { pattern: "BIGBASKET", merchantName: "BigBasket", categoryId: "groceries" },
  { pattern: "BLINKIT", merchantName: "Blinkit", categoryId: "groceries" },
  { pattern: "ZEPTO", merchantName: "Zepto", categoryId: "groceries" },
  { pattern: "INSTAMART", merchantName: "Swiggy Instamart", categoryId: "groceries" },
  { pattern: "DMART", merchantName: "DMart", categoryId: "groceries" },
  { pattern: "RELIANCE SMART", merchantName: "Reliance Smart", categoryId: "groceries" },
  { pattern: "MORE SUPERMARKET", merchantName: "More Supermarket", categoryId: "groceries" },
  { pattern: "DUNZO", merchantName: "Dunzo", categoryId: "groceries" },
  // Shopping
  { pattern: "AMAZON", merchantName: "Amazon", categoryId: "shopping" },
  { pattern: "FLIPKART", merchantName: "Flipkart", categoryId: "shopping" },
  { pattern: "MYNTRA", merchantName: "Myntra", categoryId: "shopping" },
  { pattern: "AJIO", merchantName: "Ajio", categoryId: "shopping" },
  { pattern: "NYKAA", merchantName: "Nykaa", categoryId: "shopping" },
  { pattern: "CROMA", merchantName: "Croma", categoryId: "shopping" },
  { pattern: "DECATHLON", merchantName: "Decathlon", categoryId: "shopping" },
  { pattern: "IKEA", merchantName: "IKEA", categoryId: "shopping" },
  { pattern: "MEESHO", merchantName: "Meesho", categoryId: "shopping" },
  // Transport
  { pattern: "UBER", merchantName: "Uber", categoryId: "transport" },
  { pattern: "OLA", merchantName: "Ola", categoryId: "transport" },
  { pattern: "RAPIDO", merchantName: "Rapido", categoryId: "transport" },
  { pattern: "METRO", merchantName: "Metro Rail", categoryId: "transport" },
  { pattern: "FASTAG", merchantName: "FASTag Toll", categoryId: "transport" },
  { pattern: "INDIAN OIL", merchantName: "IndianOil", categoryId: "transport" },
  { pattern: "HPCL", merchantName: "HPCL Fuel", categoryId: "transport" },
  { pattern: "BPCL", merchantName: "BPCL Fuel", categoryId: "transport" },
  { pattern: "SHELL", merchantName: "Shell Fuel", categoryId: "transport" },
  // Bills & Utilities
  { pattern: "AIRTEL", merchantName: "Airtel", categoryId: "utilities" },
  { pattern: "JIO", merchantName: "Jio", categoryId: "utilities" },
  { pattern: "VODAFONE", merchantName: "Vi", categoryId: "utilities" },
  { pattern: "BESCOM", merchantName: "BESCOM", categoryId: "utilities" },
  { pattern: "TATA POWER", merchantName: "Tata Power", categoryId: "utilities" },
  { pattern: "ADANI ELECTRICITY", merchantName: "Adani Electricity", categoryId: "utilities" },
  { pattern: "ACT FIBERNET", merchantName: "ACT Fibernet", categoryId: "utilities" },
  { pattern: "INDANE", merchantName: "Indane Gas", categoryId: "utilities" },
  { pattern: "HP GAS", merchantName: "HP Gas", categoryId: "utilities" },
  // Entertainment
  { pattern: "NETFLIX", merchantName: "Netflix", categoryId: "entertainment" },
  { pattern: "SPOTIFY", merchantName: "Spotify", categoryId: "entertainment" },
  { pattern: "HOTSTAR", merchantName: "Disney+ Hotstar", categoryId: "entertainment" },
  { pattern: "BOOKMYSHOW", merchantName: "BookMyShow", categoryId: "entertainment" },
  { pattern: "PVR", merchantName: "PVR Cinemas", categoryId: "entertainment" },
  { pattern: "INOX", merchantName: "INOX", categoryId: "entertainment" },
  { pattern: "YOUTUBE", merchantName: "YouTube", categoryId: "entertainment" },
  { pattern: "PRIME VIDEO", merchantName: "Prime Video", categoryId: "entertainment" },
  // Healthcare
  { pattern: "APOLLO PHARMACY", merchantName: "Apollo Pharmacy", categoryId: "healthcare" },
  { pattern: "PHARMEASY", merchantName: "PharmEasy", categoryId: "healthcare" },
  { pattern: "1MG", merchantName: "Tata 1mg", categoryId: "healthcare" },
  { pattern: "PRACTO", merchantName: "Practo", categoryId: "healthcare" },
  { pattern: "MEDPLUS", merchantName: "MedPlus", categoryId: "healthcare" },
  // Education
  { pattern: "UDEMY", merchantName: "Udemy", categoryId: "education" },
  { pattern: "COURSERA", merchantName: "Coursera", categoryId: "education" },
  // Travel
  { pattern: "IRCTC", merchantName: "IRCTC", categoryId: "travel" },
  { pattern: "MAKEMYTRIP", merchantName: "MakeMyTrip", categoryId: "travel" },
  { pattern: "GOIBIBO", merchantName: "Goibibo", categoryId: "travel" },
  { pattern: "INDIGO", merchantName: "IndiGo Airlines", categoryId: "travel" },
  { pattern: "AIR INDIA", merchantName: "Air India", categoryId: "travel" },
  // Rent
  { pattern: "NOBROKER", merchantName: "NoBroker", categoryId: "rent" },
  { pattern: "CRED RENT", merchantName: "CRED RentPay", categoryId: "rent" },
  // Financial Charges
  { pattern: "ANNUAL FEE", merchantName: "Bank Annual Fee", categoryId: "financial_charges" },
  { pattern: "SMS CHARGE", merchantName: "SMS Alert Charge", categoryId: "financial_charges" },
  { pattern: "LATE FEE", merchantName: "Late Payment Fee", categoryId: "financial_charges" },
  { pattern: "CONVENIENCE FEE", merchantName: "Convenience Fee", categoryId: "financial_charges" },
  // Income keywords
  { pattern: "SALARY", merchantName: "Salary Credit", categoryId: "salary" },
  { pattern: "PAYROLL", merchantName: "Payroll", categoryId: "salary" },
  { pattern: "INTEREST CREDIT", merchantName: "Bank Interest", categoryId: "interest" },
  { pattern: "INT.PD", merchantName: "Bank Interest", categoryId: "interest" },
  { pattern: "DIVIDEND", merchantName: "Dividend", categoryId: "other_income" },
];

export function buildDefaultMerchantRules(now = Date.now()): MerchantRule[] {
  return DEFAULT_MERCHANT_SEED.map((item, idx) => ({
    id: `default-rule-${idx + 1}`,
    merchantPattern: item.pattern,
    merchantName: item.merchantName,
    categoryId: item.categoryId,
    matchType: item.matchType ?? "contains",
    priority: 100,
    source: "default",
    createdAt: now,
  }));
}
