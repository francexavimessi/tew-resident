import type { AmenityIconName } from '@tew-resident/shared/amenity-icons';

/** What each icon shows, for the people who choose one. */
export const AMENITY_ICON_TH: Readonly<Record<AmenityIconName, string>> = {
  Check: 'เครื่องหมายถูก',
  AirVent: 'แอร์',
  Fan: 'พัดลม',
  Wifi: 'Wi-Fi',
  Router: 'เราเตอร์',
  Tv: 'ทีวี',
  Refrigerator: 'ตู้เย็น',
  Microwave: 'ไมโครเวฟ',
  ShowerHead: 'ฝักบัว',
  Bath: 'อ่างอาบน้ำ',
  Heater: 'เครื่องทำน้ำอุ่น',
  Bed: 'เตียง',
  BedDouble: 'เตียงคู่',
  BedSingle: 'เตียงเดี่ยว',
  Sofa: 'โซฟา',
  Armchair: 'เก้าอี้',
  LampDesk: 'โต๊ะทำงาน',
  Lamp: 'โคมไฟ',
  Blinds: 'ม่าน',
  Vault: 'ตู้เซฟ',
  Plug: 'ปลั๊กไฟ',
  Zap: 'ไฟฟ้า',
  Droplets: 'น้ำ',
  Sun: 'แสงแดด',
  Wind: 'ลม',
  WashingMachine: 'เครื่องซักผ้า',
  Shirt: 'เสื้อผ้า',
  CookingPot: 'ทำอาหาร',
  Utensils: 'ร้านอาหาร',
  Coffee: 'กาแฟ',
  Store: 'ร้านค้า',
  Package: 'พัสดุ',
  Printer: 'เครื่องพิมพ์',
  ArrowUpDown: 'ลิฟต์',
  Dumbbell: 'ฟิตเนส',
  Waves: 'สระว่ายน้ำ',
  Trees: 'สวน',
  PawPrint: 'สัตว์เลี้ยง',
  CigaretteOff: 'ห้ามสูบบุหรี่',
  Car: 'รถยนต์',
  SquareParking: 'ที่จอดรถ',
  Motorbike: 'มอเตอร์ไซค์',
  Bike: 'จักรยาน',
  Cctv: 'กล้องวงจรปิด',
  ShieldCheck: 'รักษาความปลอดภัย',
  KeyRound: 'กุญแจ',
  Fingerprint: 'สแกนลายนิ้วมือ',
  Lock: 'ล็อก',
  DoorClosed: 'ประตู',
};

/** "WashingMachine" as "washing-machine", and something random after it: a code is unique. */
export function newAmenityCode(icon: string): string {
  const words = icon.replace(/(?<=[a-z])(?=[A-Z])/g, '-').toLowerCase();
  const random = crypto.getRandomValues(new Uint8Array(6));
  return `${words}-${[...random].map((byte) => (byte % 36).toString(36)).join('')}`;
}
