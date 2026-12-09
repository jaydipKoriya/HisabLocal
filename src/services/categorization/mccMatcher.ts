const MCC_MAP: Record<string, { categoryId: string; label: string }> = {
  // Groceries & Supermarkets
  "5411": { categoryId: "groceries", label: "Grocery Stores / Supermarkets" },
  "5422": { categoryId: "groceries", label: "Meat & Provision Stores" },
  "5451": { categoryId: "groceries", label: "Dairy Products" },
  "5499": { categoryId: "groceries", label: "Food & Convenience Stores" },
  // Food & Dining
  "5811": { categoryId: "food", label: "Caterers" },
  "5812": { categoryId: "food", label: "Eating Places / Restaurants" },
  "5813": { categoryId: "food", label: "Drinking Places / Cafes" },
  "5814": { categoryId: "food", label: "Fast Food Restaurants" },
  "5462": { categoryId: "food", label: "Bakeries" },
  // Transport & Fuel
  "4111": { categoryId: "transport", label: "Commuter Transport" },
  "4121": { categoryId: "transport", label: "Taxicabs & Rideshares" },
  "4131": { categoryId: "transport", label: "Bus Lines" },
  "5541": { categoryId: "transport", label: "Service Stations / Fuel" },
  "5542": { categoryId: "transport", label: "Automated Fuel Dispensers" },
  "4784": { categoryId: "transport", label: "Tolls & Bridge Fees" },
  // Travel
  "3000": { categoryId: "travel", label: "Airlines" },
  "4511": { categoryId: "travel", label: "Airlines & Air Carriers" },
  "4112": { categoryId: "travel", label: "Passenger Railways" },
  "7011": { categoryId: "travel", label: "Hotels & Lodging" },
  "4722": { categoryId: "travel", label: "Travel Agencies" },
  // Utilities
  "4812": { categoryId: "utilities", label: "Telecommunication Equipment" },
  "4814": { categoryId: "utilities", label: "Telecommunication Services" },
  "4899": { categoryId: "utilities", label: "Cable & Streaming Utilities" },
  "4900": { categoryId: "utilities", label: "Electric, Gas, Water Utilities" },
  // Healthcare
  "5912": { categoryId: "healthcare", label: "Drug Stores & Pharmacies" },
  "8011": { categoryId: "healthcare", label: "Doctors & Physicians" },
  "8062": { categoryId: "healthcare", label: "Hospitals" },
  "8071": { categoryId: "healthcare", label: "Medical Labs" },
  // Entertainment
  "7832": { categoryId: "entertainment", label: "Motion Picture Theaters" },
  "7922": { categoryId: "entertainment", label: "Event Tickets" },
  "7996": { categoryId: "entertainment", label: "Amusement Parks" },
  // Shopping
  "5311": { categoryId: "shopping", label: "Department Stores" },
  "5651": { categoryId: "shopping", label: "Family Clothing Stores" },
  "5691": { categoryId: "shopping", label: "Apparel & Accessory Stores" },
  "5732": { categoryId: "shopping", label: "Electronics Stores" },
  "5942": { categoryId: "shopping", label: "Book Stores" },
  "5999": { categoryId: "shopping", label: "Specialty Retail" },
  // Education
  "8211": { categoryId: "education", label: "Elementary & Secondary Schools" },
  "8220": { categoryId: "education", label: "Colleges & Universities" },
  "8299": { categoryId: "education", label: "Educational Services" },
  // Financial Charges
  "6012": { categoryId: "financial_charges", label: "Financial Institutions" },
  "6051": { categoryId: "financial_charges", label: "Quasi Cash / Fees" },
};

export function matchMCC(mcc?: string): { categoryId: string; label: string; confidence: number } | null {
  if (!mcc) return null;
  const code = mcc.trim().padStart(4, "0");
  const hit = MCC_MAP[code];
  if (!hit) return null;
  return { ...hit, confidence: 0.85 };
}
