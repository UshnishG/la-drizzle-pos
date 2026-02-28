import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';

// Load env vars
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing Supabase credentials in .env');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

const newMenuItems = [
    // Milk Shake & Ice Cream
    { category: 'Milk Shake & Ice Cream', name: 'Vennila', price: 75, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Strawberry', price: 75, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Chocolate', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Butter Scotch', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Pista', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Spanish Delite', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Black Current', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Cherry', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Cashew', price: 90, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Fig Fruit', price: 100, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Kashmir', price: 85, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Oman', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Saudi', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Thamam', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Mango Shake', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Papaya', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Pipeapple', price: 90, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Chikku', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Aanar', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Tender Cocount', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Semam', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Badam Shake', price: 100, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Oreo Shake', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Cara Milk Nuts', price: 80, tax_type: 'food_gst' },
    { category: 'Milk Shake & Ice Cream', name: 'Til Tak', price: 80, tax_type: 'food_gst' },

    // Falooda
    { category: 'Falooda', name: 'Royal Falooda', price: 150, tax_type: 'food_gst' },
    { category: 'Falooda', name: 'Pista Falooda', price: 160, tax_type: 'food_gst' },
    { category: 'Falooda', name: 'Butter Falooda', price: 170, tax_type: 'food_gst' },
    { category: 'Falooda', name: 'MGS Special Falooda', price: 210, tax_type: 'food_gst' },

    // Fresh Limes
    { category: 'Fresh Limes', name: 'Fresh Limes', price: 20, tax_type: 'food_gst' },
    { category: 'Fresh Limes', name: 'Ginger Limes', price: 20, tax_type: 'food_gst' },
    { category: 'Fresh Limes', name: 'Mint Limes', price: 35, tax_type: 'food_gst' },
    { category: 'Fresh Limes', name: 'Soda Limes', price: 25, tax_type: 'food_gst' },
    { category: 'Fresh Limes', name: 'Grapes Limes', price: 30, tax_type: 'food_gst' },
    { category: 'Fresh Limes', name: 'Curry leaves Limes', price: 35, tax_type: 'food_gst' },

    // Fruits Salad
    { category: 'Fruits Salad', name: 'Fruits Salad Pudding', price: 100, tax_type: 'food_gst' },
    { category: 'Fruits Salad', name: 'Dry Fruits Salad', price: 80, tax_type: 'food_gst' },

    // Mutton
    { category: 'Mutton', name: 'Mutton Chops', price: 190, tax_type: 'food_gst' },
    { category: 'Mutton', name: 'Mutton Chukka', price: 130, tax_type: 'food_gst' },
    { category: 'Mutton', name: 'Mutton Fry', price: 120, tax_type: 'food_gst' },
    { category: 'Mutton', name: 'Mutton boti Fry', price: 80, tax_type: 'food_gst' },

    // Fish
    { category: 'Fish', name: 'Fish Fry', price: 100, tax_type: 'food_gst' },
    { category: 'Fish', name: 'Fish Curry', price: 100, tax_type: 'food_gst' },
    { category: 'Fish', name: 'Fish 65', price: 100, tax_type: 'food_gst' },
    { category: 'Fish', name: 'Fish Masala', price: 120, tax_type: 'food_gst' },
    { category: 'Fish', name: 'Chilli Fish', price: 130, tax_type: 'food_gst' },
    { category: 'Fish', name: 'Prawns Fry', price: 170, tax_type: 'food_gst' },
    { category: 'Fish', name: 'prawns Masala', price: 180, tax_type: 'food_gst' },
    { category: 'Fish', name: 'prawns Curry', price: 180, tax_type: 'food_gst' },
    { category: 'Fish', name: 'chilli Prawns', price: 180, tax_type: 'food_gst' },

    // Dinner
    { category: 'Dinner', name: 'Parotta', price: 15, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Veechu Parotta', price: 25, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Open Veechu Parotta', price: 25, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Veechu Egg Parotta', price: 70, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Piece Parotta', price: 25, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Kothu Parotta', price: 70, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Mutton Kaima Parotta', price: 180, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Chicken Kaima Parotta', price: 170, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Mutton Murtabak Parotta', price: 180, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Chicken Murtabak Parotta', price: 170, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Oil Parotta', price: 25, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Without Oil Parotta', price: 20, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Panchu Parotta', price: 25, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Sweet Parotta', price: 30, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Banana Leaf Mutton Parotta', price: 210, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Banana Leaf Chicken Parotta', price: 170, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Chappathi', price: 40, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Chicken Dum Parotta', price: 300, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Mushroom Dosa', price: 120, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Chicken Dosa', price: 130, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Mutton Dosa', price: 160, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Idlyappam / Paya', price: 80, tax_type: 'food_gst' },
    { category: 'Dinner', name: 'Appam / Chicken Gravy', price: 135, tax_type: 'food_gst' },

    // Chinese
    { category: 'Chinese', name: 'Veg Manchuriyan', price: 100, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Gobi Manchuriyan', price: 90, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Chilli Gobi Manchuriyan', price: 90, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'mushroom Gravy', price: 120, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Mushroom Manchurian', price: 120, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Crispy Veg', price: 120, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Szechwan Chicken', price: 150, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Chilli Chicken', price: 120, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Ginger Chicken', price: 140, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Dragon Chicken', price: 150, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Shawarma Roll', price: 80, tax_type: 'food_gst' },
    { category: 'Chinese', name: 'Shawarma Plate', price: 110, tax_type: 'food_gst' },

    // Fried Rice
    { category: 'Fried Rice', name: 'Veg Fried Rice', price: 80, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Egg Fried Rice', price: 90, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Chicken Fried Rice', price: 120, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Mushroom Fried Rice', price: 100, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Panner Fried Rice', price: 110, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Mixed Fried Rice', price: 140, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Schezwan Chicken Fried Rice', price: 140, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'schezwan Veg Fried Rice', price: 100, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Taiwanese Chicken Fried Rice', price: 130, tax_type: 'food_gst' },
    { category: 'Fried Rice', name: 'Taiwanese Veg Fried Rice', price: 110, tax_type: 'food_gst' },

    // Noodles
    { category: 'Noodles', name: 'Chicken Noodles', price: 110, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Veg Noodles', price: 80, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Egg Noodles', price: 90, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Mixed Noodles', price: 130, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Schezwan Chicken Noodles', price: 140, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Schezwan Veg Noodles', price: 110, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Taiwanese Chicken Noodles', price: 140, tax_type: 'food_gst' },
    { category: 'Noodles', name: 'Taiwanese Veg Noodles', price: 100, tax_type: 'food_gst' },

    // BAR ITEMS (tax_type: alcohol_vat)
    // Gin
    { category: 'Gin', name: 'Domestic Gin', price: 200, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Gordon', price: 325, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Beefeater', price: 325, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Bombay Sapphire', price: 375, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Tanqueray', price: 375, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Hapusa', price: 400, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Jodhpur London Dry', price: 600, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Roku', price: 700, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Tanqueray No.10', price: 700, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Monkey 47', price: 800, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Hendricks', price: 700, tax_type: 'alcohol_vat' },
    { category: 'Gin', name: 'Cobalto', price: 700, tax_type: 'alcohol_vat' },

    // Rum
    { category: 'Rum', name: 'Old Monk', price: 200, tax_type: 'alcohol_vat' },
    { category: 'Rum', name: 'Captain Morgan', price: 200, tax_type: 'alcohol_vat' },
    { category: 'Rum', name: 'Black by Bacardi', price: 200, tax_type: 'alcohol_vat' },
    { category: 'Rum', name: 'Bacardi Carta', price: 200, tax_type: 'alcohol_vat' },
    { category: 'Rum', name: 'Bacardi Limon', price: 225, tax_type: 'alcohol_vat' },
    { category: 'Rum', name: 'Bacardi Cuatro 4 Yrs', price: 325, tax_type: 'alcohol_vat' },
    { category: 'Rum', name: 'Bacardi Ocho 8 Yrs', price: 450, tax_type: 'alcohol_vat' },

    // Blended Scotch Whisky
    { category: 'Blended Scotch Whisky', name: 'Oaksmith Gold', price: 200, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: '100 Pipers', price: 275, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Black Dog', price: 275, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Black & White', price: 275, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Vat 69', price: 275, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Dewar\'s White Label', price: 275, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Teachers Highland', price: 325, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: '100 Pipers 12 Yrs', price: 325, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Black Dog Tr Gold', price: 325, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Teachers 50', price: 375, tax_type: 'alcohol_vat' },
    { category: 'Blended Scotch Whisky', name: 'Teachers 12 Years', price: 375, tax_type: 'alcohol_vat' }
];

async function seed() {
    console.log('Seeding menu database...');

    // We can't safely TRUNCATE due to existing orders and constraints.
    // Instead, delete all records where id is not null (so, all of them)
    // but wait if there are foreign keys from order_items, they will throw errors.
    // We will delete order_items and orders first to be safe since this is a hard reset request.
    console.log('Clearing old order cache...');
    await supabase.from('order_items').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await supabase.from('orders').delete().neq('id', '00000000-0000-0000-0000-000000000000');

    console.log('Clearing old menu items...');
    await supabase.from('menu_item_variants').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await supabase.from('menu_items').delete().neq('id', '00000000-0000-0000-0000-000000000000');

    console.log('Inserting new items...');
    const { error } = await supabase.from('menu_items').insert(
        newMenuItems.map(m => ({
            ...m,
            is_available: true,
            has_variants: false
        }))
    );

    if (error) {
        console.error('Error inserting rows:', error);
    } else {
        console.log('Successfully seeded completely new menu.');
    }

    process.exit();
}

seed();
