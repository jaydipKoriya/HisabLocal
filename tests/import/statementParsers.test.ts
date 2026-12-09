import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { detectBankAndMapping, mapRowsToRawTransactions } from "../../src/services/import/columnMapper";
import { parseCSVText } from "../../src/services/import/csvParser";
import { parseExcelBuffer } from "../../src/services/import/excelParser";
import { extractRowsFromPDFLines } from "../../src/services/import/pdfParser";
import { normalizeDescription } from "../../src/services/transaction/normalizer";
import { rupeesToPaise } from "../../src/utils/currency";
import { parseStatementDate } from "../../src/utils/dates";

describe("Statement Parsers & Normalizer", () => {
  it("parses HDFC CSV with metadata preamble and detects bank columns", async () => {
    const csv = [
      "HDFC Bank Statement,,,,",
      "Account Holder: Demo User,,,,",
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "08-12-2026,UPI/P2M/458712/SWIGGY/abc@okaxis,450.00,,25000.00",
      "09-12-2026,NEFT-SALARY-ACME,,95000.00,120000.00",
    ].join("\n");

    const parsed = await parseCSVText(csv);
    expect(parsed.headers).toEqual(["Date", "Narration", "Withdrawal", "Deposit", "Closing Balance"]);
    expect(parsed.rows).toHaveLength(2);

    const detected = detectBankAndMapping(parsed.headers);
    expect(detected.detectedBank).toBe("HDFC Bank");
    expect(detected.mapping.date).toBe("Date");
    expect(detected.mapping.description).toBe("Narration");
    expect(detected.mapping.debit).toBe("Withdrawal");
    expect(detected.mapping.credit).toBe("Deposit");

    const { rawTransactions, failedRows } = mapRowsToRawTransactions(parsed.rows, detected.mapping);
    expect(failedRows).toBe(0);
    expect(rawTransactions).toHaveLength(2);
    expect(rawTransactions[0].debit).toBe(450);
    expect(rawTransactions[1].credit).toBe(95000);
  });

  it("parses Excel XLSX buffer cleanly", () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Txn Date", "Description", "Debit", "Credit", "Balance"],
      ["08/12/2026", "UPI/AMAZON", 1200.5, "", 23800],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Sheet1");
    const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

    const parsed = parseExcelBuffer(out);
    expect(parsed.rows).toHaveLength(1);
    const detected = detectBankAndMapping(parsed.headers);
    expect(detected.detectedBank).toBe("SBI");
    const { rawTransactions } = mapRowsToRawTransactions(parsed.rows, detected.mapping);
    expect(rawTransactions[0].debit).toBe(1200.5);
  });

  it("reconstructs structured rows from PDF text lines", () => {
    const lines = [
      "Statement of Account",
      "08-12-2026 UPI/P2M/458712/SWIGGY 450.00 25,000.00",
      "09-12-2026 NEFT SALARY CREDIT 95,000.00 CR 1,20,000.00",
    ];
    const parsed = extractRowsFromPDFLines(lines);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].Debit).toBe("450.00");
    expect(parsed.rows[1].Credit).toContain("95,000.00");
  });

  it("normalizes merchant descriptions and converts rupees to integer paise accurately", () => {
    expect(normalizeDescription("UPI/P2M/458712/SWIGGY/abc@okaxis")).toBe("SWIGGY");
    expect(normalizeDescription("POS 000123 NETFLIX.COM")).toBe("NETFLIX");
    expect(rupeesToPaise("1,200.50")).toBe(120050);
    expect(rupeesToPaise(450)).toBe(45000);
    expect(rupeesToPaise("₹1,20,050.75")).toBe(12005075);
  });

  it("handles single Amount + Dr/Cr columns with Description header (does not confuse cr with Description)", async () => {
    const csv = [
      "Account Summary",
      "Date;Description;Amount;Dr/Cr;Balance",
      "01-Dec-2026;UPI/SWIGGY;450.00;DR;25000.00",
      "02.12.2026;SALARY NEFT;95000.00;CR;120000.00",
    ].join("\n");

    const parsed = await parseCSVText(csv);
    const detected = detectBankAndMapping(parsed.headers);
    expect(detected.mapping.description).toBe("Description");
    expect(detected.mapping.debit).toBeUndefined();
    expect(detected.mapping.credit).toBeUndefined();
    expect(detected.mapping.amount).toBe("Amount");
    expect(detected.mapping.typeColumn).toBe("Dr/Cr");

    const { rawTransactions, failedRows } = mapRowsToRawTransactions(parsed.rows, detected.mapping);
    expect(failedRows).toBe(0);
    expect(rawTransactions).toHaveLength(2);
    expect(rawTransactions[0].debit).toBe(450);
    expect(rawTransactions[1].credit).toBe(95000);
    expect(parseStatementDate("01-Dec-2026")).not.toBeNull();
    expect(parseStatementDate("02.12.2026")).not.toBeNull();
  });

  it("extracts PDF rows with month-name dates and optional Value Date", () => {
    const lines = [
      "01-Dec-2026 01-Dec-2026 UPI/ZOMATO/12345 350.00 24,650.00",
      "02/Dec/2026 UPI/SALARY CREDIT 50,000.00 CR 74,650.00",
    ];
    const parsed = extractRowsFromPDFLines(lines);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].Debit).toBe("350.00");
    expect(parsed.rows[1].Credit).toContain("50,000.00");
  });

  it("classifies PDF deposits vs withdrawals accurately using running balance in both ascending and descending order", () => {
    // Ascending (oldest-first) where deposit narration has NO 'CREDIT' keyword
    const ascLines = [
      "Opening Balance 20,000.00",
      "01-12-2026 UPI/RAHUL SHARMA 5,000.00 25,000.00",
      "02-12-2026 UPI/SWIGGY 450.00 24,550.00",
      "03-12-2026 IMPS/88776655/CLIENT PAY 15,000.00 39,550.00",
    ];
    const ascParsed = extractRowsFromPDFLines(ascLines);
    expect(ascParsed.rows).toHaveLength(3);
    expect(ascParsed.rows[0].Credit).toBe("5,000.00");
    expect(ascParsed.rows[0].Debit).toBe("");
    expect(ascParsed.rows[1].Debit).toBe("450.00");
    expect(ascParsed.rows[1].Credit).toBe("");
    expect(ascParsed.rows[2].Credit).toBe("15,000.00");
    expect(ascParsed.rows[2].Debit).toBe("");

    // Descending (newest-first, common in ICICI/HDFC/Kotak exports)
    const descLines = [
      "03-12-2026 IMPS/88776655/CLIENT PAY 15,000.00 39,550.00",
      "02-12-2026 UPI/SWIGGY 450.00 24,550.00",
      "01-12-2026 UPI/RAHUL SHARMA 5,000.00 25,000.00",
      "Opening Balance 20,000.00",
    ];
    const descParsed = extractRowsFromPDFLines(descLines);
    expect(descParsed.rows).toHaveLength(3);
    expect(descParsed.rows[0].Credit).toBe("15,000.00");
    expect(descParsed.rows[1].Debit).toBe("450.00");
    expect(descParsed.rows[2].Credit).toBe("5,000.00");
  });

  it("handles no-space Cr/Dr suffixes, negative Withdrawal amounts, and balance-inferred single Amount CSVs", async () => {
    const csvNoSpace = [
      "Date,Description,Amount,Balance",
      "01-12-2026,UPI/FRIEND,5000.00Cr,25000.00",
      "02-12-2026,UPI/SWIGGY,450.00Dr,24550.00",
    ].join("\n");

    const parsed1 = await parseCSVText(csvNoSpace);
    const map1 = detectBankAndMapping(parsed1.headers);
    const res1 = mapRowsToRawTransactions(parsed1.rows, map1.mapping);
    expect(res1.rawTransactions[0].credit).toBe(5000);
    expect(res1.rawTransactions[0].debit).toBeUndefined();
    expect(res1.rawTransactions[1].debit).toBe(450);
    expect(res1.rawTransactions[1].credit).toBeUndefined();

    // Single Amount column WITHOUT Cr/Dr labels -> resolved via running Balance
    const csvBalanceOnly = [
      "Date,Particulars,Amount,Closing Balance",
      "01-12-2026,UPI/SWIGGY,450.00,19550.00",
      "02-12-2026,IMPS/FRIEND TRANSFER,2500.00,22050.00",
    ].join("\n");
    const parsed2 = await parseCSVText(csvBalanceOnly);
    const map2 = detectBankAndMapping(parsed2.headers);
    const res2 = mapRowsToRawTransactions(parsed2.rows, map2.mapping);
    expect(res2.rawTransactions[0].debit).toBe(450);
    expect(res2.rawTransactions[1].credit).toBe(2500);

    // Negative numbers inside explicit Withdrawal column
    const csvNegDebit = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "01-12-2026,UPI/ZOMATO,-320.00,,19680.00",
      "02-12-2026,NEFT/BONUS,,5000.00,24680.00",
    ].join("\n");
    const parsed3 = await parseCSVText(csvNegDebit);
    const map3 = detectBankAndMapping(parsed3.headers);
    const res3 = mapRowsToRawTransactions(parsed3.rows, map3.mapping);
    expect(res3.rawTransactions[0].debit).toBe(320);
    expect(res3.rawTransactions[1].credit).toBe(5000);
  });
});
