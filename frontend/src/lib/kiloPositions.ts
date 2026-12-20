import { normalizeArticleSearchQuery } from "../priceComparison/articleSearchNormalization";

export const KILO_POSITION_ROW_COUNT = 23;

export type KiloPositionCatalogRow = {
  article_number: string;
  description: string;
  search_text: string;
  unit: string;
  weight_kg: string | null;
  weight_basis: string | null;
};

export type KiloPositionCatalog = {
  revision: string;
  casefold: Record<string, string>;
  rows: KiloPositionCatalogRow[];
};

export type KiloPositionDraftRow = {
  articleNumber: string;
  description: string;
  quantity: string;
};

export type KiloPositionPayloadRow = {
  position: number;
  article_number: string;
  quantity: string;
};

export type KiloPositionCreatePayload = {
  folder_item_id: string;
  revision: string;
  sheet: string;
  date: string;
  rows: KiloPositionPayloadRow[];
};

export type KiloPositionTarget =
  | { siteId: number; assignmentId?: never }
  | { assignmentId: number; siteId?: never };

export type ExactWeight = {
  numerator: bigint;
  denominator: bigint;
};

export type KiloPositionWeightSummary = {
  lineWeights: Array<ExactWeight | null>;
  total: ExactWeight | null;
  unknownCount: number;
};

export type PreparedKiloPositionCatalog = {
  catalog: KiloPositionCatalog;
  articleByNumber: Map<string, KiloPositionCatalogRow>;
  searchRows: Array<{ row: KiloPositionCatalogRow; values: string[] }>;
};

export type KiloPositionSubmissionResult =
  | { ok: true; rows: KiloPositionPayloadRow[] }
  | { ok: false; error: string; rowIndex?: number };

export function createEmptyKiloPositionRow(): KiloPositionDraftRow {
  return { articleNumber: "", description: "", quantity: "" };
}

export function createEmptyKiloPositionRows(): KiloPositionDraftRow[] {
  return Array.from({ length: KILO_POSITION_ROW_COUNT }, createEmptyKiloPositionRow);
}

export function prepareKiloPositionCatalog(catalog: KiloPositionCatalog): PreparedKiloPositionCatalog {
  return {
    catalog,
    articleByNumber: new Map(catalog.rows.map((row) => [row.article_number, row])),
    searchRows: catalog.rows.map((row) => ({
      row,
      values: [
        row.search_text,
        normalizeArticleSearchQuery(row.article_number, catalog.casefold),
        normalizeArticleSearchQuery(row.description, catalog.casefold),
      ],
    })),
  };
}

export function searchKiloPositionCatalog(
  prepared: PreparedKiloPositionCatalog,
  query: string,
  limit = 8,
): KiloPositionCatalogRow[] {
  const maximum = Math.max(0, Math.floor(limit));
  if (maximum === 0) return [];
  const normalizedQuery = normalizeArticleSearchQuery(query, prepared.catalog.casefold);
  const matches: KiloPositionCatalogRow[] = [];
  for (const { row, values } of prepared.searchRows) {
    if (normalizedQuery && !values.some((value) => value.includes(normalizedQuery))) continue;
    matches.push(row);
    if (matches.length >= maximum) break;
  }
  return matches;
}

export function findKiloPositionArticle(
  prepared: Pick<PreparedKiloPositionCatalog, "articleByNumber">,
  articleNumber: string,
): KiloPositionCatalogRow | null {
  const key = articleNumber.trim();
  if (!key) return null;
  return prepared.articleByNumber.get(key) ?? null;
}

export function buildKiloPositionSubmissionRows(
  rows: readonly KiloPositionDraftRow[],
  prepared: Pick<PreparedKiloPositionCatalog, "articleByNumber">,
): KiloPositionSubmissionResult {
  const payloadRows: KiloPositionPayloadRow[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const hasInput = Boolean(row.articleNumber.trim() || row.description.trim() || row.quantity.trim());
    if (!hasInput) continue;
    const article = findKiloPositionArticle(prepared, row.articleNumber);
    if (!article) {
      return {
        ok: false,
        rowIndex: index,
        error: `Zeile ${index + 1}: Bitte einen Artikel aus der Suche auswählen.`,
      };
    }
    const quantity = normalizeKiloQuantity(row.quantity);
    const parsedQuantity = quantity ? parseExactDecimal(quantity) : null;
    if (!quantity || !parsedQuantity || parsedQuantity.numerator <= 0n) {
      return {
        ok: false,
        rowIndex: index,
        error: `Zeile ${index + 1}: Bitte eine Menge größer als 0 mit höchstens 10 Vorkomma- und 6 Nachkommastellen eintragen.`,
      };
    }
    payloadRows.push({ position: index + 1, article_number: article.article_number, quantity });
  }
  if (payloadRows.length === 0) {
    return { ok: false, error: "Bitte mindestens eine Kiloposition erfassen." };
  }
  return { ok: true, rows: payloadRows };
}

export function calculateKiloPositionWeights(
  rows: readonly KiloPositionDraftRow[],
  prepared: Pick<PreparedKiloPositionCatalog, "articleByNumber">,
): KiloPositionWeightSummary {
  const lineWeights: Array<ExactWeight | null> = [];
  let total: ExactWeight | null = null;
  let unknownCount = 0;
  for (const row of rows) {
    const article = findKiloPositionArticle(prepared, row.articleNumber);
    const quantity = parseExactDecimal(normalizeKiloQuantity(row.quantity) ?? "");
    if (!article || !quantity || quantity.numerator <= 0n) {
      lineWeights.push(null);
      continue;
    }
    const weight = calculateExactLineWeight(article, quantity);
    lineWeights.push(weight);
    if (!weight) {
      unknownCount += 1;
      continue;
    }
    total = total ? addExactWeights(total, weight) : weight;
  }
  return { lineWeights, total, unknownCount };
}

export function calculateExactLineWeight(
  article: Pick<KiloPositionCatalogRow, "weight_kg" | "weight_basis">,
  quantity: ExactWeight,
): ExactWeight | null {
  const weight = parseExactDecimal(article.weight_kg ?? "");
  const basis = parseExactDecimal(article.weight_basis ?? "");
  if (!weight || !basis || weight.numerator < 0n || basis.numerator <= 0n) return null;
  return reduceExactWeight({
    numerator: quantity.numerator * weight.numerator * basis.denominator,
    denominator: quantity.denominator * weight.denominator * basis.numerator,
  });
}

export function formatExactWeight(value: ExactWeight | null, fractionDigits = 2): string {
  if (!value) return "-";
  const digits = Math.max(0, Math.floor(fractionDigits));
  const factor = 10n ** BigInt(digits);
  const negative = value.numerator < 0n;
  const absoluteNumerator = negative ? -value.numerator : value.numerator;
  let scaled = (absoluteNumerator * factor) / value.denominator;
  const remainder = (absoluteNumerator * factor) % value.denominator;
  if (remainder * 2n >= value.denominator) scaled += 1n;
  const integer = scaled / factor;
  const fraction = digits > 0 ? (scaled % factor).toString().padStart(digits, "0") : "";
  return `${negative ? "−" : ""}${integer.toString()}${digits > 0 ? `,${fraction}` : ""}`;
}

export function normalizeKiloQuantity(value: string): string | null {
  const normalized = value.trim().replace(",", ".");
  return /^\d{1,10}(?:\.\d{1,6})?$/.test(normalized) ? normalized : null;
}

export function getLocalIsoDate(value = new Date()): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseExactDecimal(value: string): ExactWeight | null {
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [integer, fraction = ""] = value.split(".");
  const denominator = 10n ** BigInt(fraction.length);
  const numerator = BigInt(`${integer}${fraction}`);
  return reduceExactWeight({ numerator, denominator });
}

function addExactWeights(left: ExactWeight, right: ExactWeight): ExactWeight {
  return reduceExactWeight({
    numerator: left.numerator * right.denominator + right.numerator * left.denominator,
    denominator: left.denominator * right.denominator,
  });
}

function reduceExactWeight(value: ExactWeight): ExactWeight {
  const divisor = greatestCommonDivisor(value.numerator, value.denominator);
  return { numerator: value.numerator / divisor, denominator: value.denominator / divisor };
}

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a || 1n;
}
