import Papa from 'papaparse';
import { supabase } from '@/integrations/supabase/client';
import type { TaxType } from '@/types/database';

export interface CSVMenuItem {
  name: string;
  category: string;
  price: number;
  tax_type: TaxType;
  description?: string;
}

export async function parseMenuCSV(file: File): Promise<CSVMenuItem[]> {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        try {
          const items: CSVMenuItem[] = results.data.map((row: any) => {
            const price = parseFloat(row.price);
            if (isNaN(price)) {
              throw new Error(`Invalid price for item: ${row.name}`);
            }
            
            const taxType = row.tax_type?.toLowerCase() || 'food_gst';
            if (!['food_gst', 'alcohol_vat', 'none'].includes(taxType)) {
              throw new Error(`Invalid tax_type for item: ${row.name}. Must be food_gst (Kitchen/GST), alcohol_vat (Bar/GST), or none`);
            }
            
            return {
              name: row.name?.trim() || '',
              category: row.category?.trim() || 'Uncategorized',
              price,
              tax_type: taxType as TaxType,
              description: row.description?.trim() || '',
            };
          });
          
          // Validate all items have names
          const invalidItems = items.filter(item => !item.name);
          if (invalidItems.length > 0) {
            throw new Error('Some items are missing names');
          }
          
          resolve(items);
        } catch (error) {
          reject(error);
        }
      },
      error: (error) => {
        reject(error);
      },
    });
  });
}

export async function uploadMenuItems(items: CSVMenuItem[]): Promise<{ success: number; errors: string[] }> {
  const errors: string[] = [];
  let success = 0;
  
  for (const item of items) {
    const { error } = await supabase
      .from('menu_items')
      .insert({
        name: item.name,
        category: item.category,
        price: item.price,
        tax_type: item.tax_type,
        description: item.description || '',
        is_available: true,
        has_variants: false,
      });
    
    if (error) {
      errors.push(`${item.name}: ${error.message}`);
    } else {
      success++;
    }
  }
  
  return { success, errors };
}
