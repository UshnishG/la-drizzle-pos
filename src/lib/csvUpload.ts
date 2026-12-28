import Papa from 'papaparse';
import type { MenuStation, TaxType } from '@/types/database';

export interface ImportMenuItem {
  name: string;
  category: string;
  price: number;
  station: MenuStation;
  tax_type: TaxType;
  description?: string;
}

/**
 * Parses a CSV file into previewable menu items without mutating the database.
 */
export async function parseMenuCSV(file: File): Promise<ImportMenuItem[]> {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        try {
          const items: ImportMenuItem[] = (results.data as Record<string, string>[]).map((row) => {
            const name = (row.name || row.Name || '').trim();
            const category = (row.category || row.Category || 'Uncategorized').trim();
            const price = parseFloat(row.price || row.Price || '0');
            if (!name) throw new Error('One or more rows are missing a menu item name.');
            if (Number.isNaN(price) || price < 0) throw new Error(`Invalid price for "${name}".`);

            const rawStation = (row.station || row.Station || '').trim().toLowerCase();
            const rawTax = (row.tax_type || '').trim().toLowerCase();
            const station: MenuStation =
              rawStation === 'bar' || rawTax === 'alcohol_vat' ? 'bar' : 'kitchen';
            const tax_type: TaxType =
              rawTax === 'alcohol_vat' || rawTax === 'food_gst' || rawTax === 'none'
                ? rawTax
                : station === 'bar'
                ? 'alcohol_vat'
                : 'food_gst';

            return {
              name,
              category,
              price,
              station,
              tax_type,
              description: (row.description || '').trim(),
            };
          });
          resolve(items);
        } catch (err) {
          reject(err);
        }
      },
      error: (err) => reject(err),
    });
  });
}

/**
 * Parses the local server/menu.json tuple format: [name, category, priceInPaise, suggestedStation].
 * Divides priceInPaise by 100 for INR decimal rupee columns.
 */
export function parseLegacyMenuJson(rawTuples: Array<[string, string, number, string]>): ImportMenuItem[] {
  return rawTuples.map(([name, category, priceInPaise, suggestedStation]) => {
    const station: MenuStation = suggestedStation === 'bar' ? 'bar' : 'kitchen';
    return {
      name: String(name || '').trim(),
      category: String(category || 'Uncategorized').trim(),
      price: Math.round(Number(priceInPaise || 0)) / 100,
      station,
      tax_type: station === 'bar' ? 'alcohol_vat' : 'food_gst',
      description: '',
    };
  });
}
