// Crops the hotline knows. `dataset` holds the commodity names used by the Agmarknet daily
// price data on data.gov.in; matching is on normalised names so small spelling changes still work.

export interface Commodity {
  key: string;
  dataset: string[];
  hi: string;
  mr: string;
  en: string;
}

export const COMMODITIES: readonly Commodity[] = [
  { key: 'onion', dataset: ['Onion'], hi: 'प्याज़', mr: 'कांदा', en: 'onion' },
  { key: 'tomato', dataset: ['Tomato'], hi: 'टमाटर', mr: 'टोमॅटो', en: 'tomato' },
  { key: 'potato', dataset: ['Potato'], hi: 'आलू', mr: 'बटाटा', en: 'potato' },
  { key: 'soybean', dataset: ['Soyabean', 'Soybean'], hi: 'सोयाबीन', mr: 'सोयाबीन', en: 'soybean' },
  { key: 'cotton', dataset: ['Cotton'], hi: 'कपास', mr: 'कापूस', en: 'cotton' },
  { key: 'wheat', dataset: ['Wheat'], hi: 'गेहूँ', mr: 'गहू', en: 'wheat' },
  { key: 'jowar', dataset: ['Jowar(Sorghum)', 'Jowar'], hi: 'ज्वार', mr: 'ज्वारी', en: 'jowar' },
  { key: 'bajra', dataset: ['Bajra(Pearl Millet/Cumbu)', 'Bajra'], hi: 'बाजरा', mr: 'बाजरी', en: 'bajra' },
  { key: 'maize', dataset: ['Maize'], hi: 'मक्का', mr: 'मका', en: 'maize' },
  { key: 'tur', dataset: ['Arhar (Tur/Red Gram)(Whole)', 'Arhar(Tur/Red Gram)(Whole)', 'Red gram/Arhar/Tur(whole)', 'Tur'], hi: 'अरहर', mr: 'तूर', en: 'tur' },
  { key: 'chana', dataset: ['Bengal Gram(Gram)(Whole)', 'Gram'], hi: 'चना', mr: 'हरभरा', en: 'chana' },
  { key: 'moong', dataset: ['Green Gram (Moong)(Whole)', 'Green Gram(Moong)(Whole)'], hi: 'मूँग', mr: 'मूग', en: 'moong' },
  { key: 'urad', dataset: ['Black Gram (Urd Beans)(Whole)', 'Black Gram(Urd Beans)(Whole)'], hi: 'उड़द', mr: 'उडीद', en: 'urad' },
  { key: 'groundnut', dataset: ['Groundnut', 'Groundnut pods(raw)'], hi: 'मूँगफली', mr: 'भुईमूग', en: 'groundnut' },
  { key: 'turmeric', dataset: ['Turmeric'], hi: 'हल्दी', mr: 'हळद', en: 'turmeric' },
  { key: 'grapes', dataset: ['Grapes'], hi: 'अंगूर', mr: 'द्राक्षे', en: 'grapes' },
  { key: 'pomegranate', dataset: ['Pomegranate'], hi: 'अनार', mr: 'डाळिंब', en: 'pomegranate' },
  { key: 'banana', dataset: ['Banana'], hi: 'केला', mr: 'केळी', en: 'banana' },
  { key: 'green_chilli', dataset: ['Green Chilli'], hi: 'हरी मिर्च', mr: 'हिरवी मिरची', en: 'green chilli' },
  { key: 'garlic', dataset: ['Garlic'], hi: 'लहसुन', mr: 'लसूण', en: 'garlic' },
  { key: 'ginger', dataset: ['Ginger(Green)', 'Ginger'], hi: 'अदरक', mr: 'आले', en: 'ginger' },
  { key: 'cauliflower', dataset: ['Cauliflower'], hi: 'फूलगोभी', mr: 'फुलकोबी', en: 'cauliflower' },
  { key: 'cabbage', dataset: ['Cabbage'], hi: 'पत्तागोभी', mr: 'कोबी', en: 'cabbage' },
  { key: 'brinjal', dataset: ['Brinjal'], hi: 'बैंगन', mr: 'वांगी', en: 'brinjal' },
  { key: 'okra', dataset: ['Bhindi(Ladies Finger)', 'Bhindi', 'Ladies Finger'], hi: 'भिंडी', mr: 'भेंडी', en: 'okra' },
  { key: 'lemon', dataset: ['Lemon', 'Lime'], hi: 'नींबू', mr: 'लिंबू', en: 'lemon' },
  { key: 'orange', dataset: ['Orange'], hi: 'संतरा', mr: 'संत्री', en: 'orange' },
  { key: 'paddy', dataset: ['Paddy(Dhan)(Common)', 'Paddy(Dhan)', 'Paddy(Common)'], hi: 'धान', mr: 'भात', en: 'paddy' },
  { key: 'coriander', dataset: ['Coriander(Leaves)'], hi: 'हरा धनिया', mr: 'कोथिंबीर', en: 'coriander leaves' },
  { key: 'methi', dataset: ['Methi(Leaves)'], hi: 'मेथी', mr: 'मेथी', en: 'methi leaves' },
];

export const COMMODITY_KEYS = COMMODITIES.map((c) => c.key);

export function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const byDataset = new Map<string, Commodity>();
for (const c of COMMODITIES) for (const d of c.dataset) byDataset.set(normName(d), c);

export function commodityByKey(key: string): Commodity | undefined {
  return COMMODITIES.find((c) => c.key === key);
}

/** Maps a dataset commodity name to our crop, or undefined for crops the hotline does not cover. */
export function commodityFromDataset(name: string): Commodity | undefined {
  return byDataset.get(normName(name));
}

export function cropName(key: string, lang: 'hi-IN' | 'mr-IN' | 'en-IN'): string {
  const c = commodityByKey(key);
  if (!c) return key;
  return lang === 'hi-IN' ? c.hi : lang === 'mr-IN' ? c.mr : c.en;
}
