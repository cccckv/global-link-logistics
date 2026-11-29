export const CONTAINER_FEE_SUBJECTS = [
  { value: 'BOOKING_FEE', label: '🚢 海运订舱费 (BOOKING_FEE)', badge: '整柜干线', defaultCurrency: 'USD' },
  { value: 'PORT_SURCHARGE', label: '⚓ 出口港杂费 (PORT_SURCHARGE)', badge: '港杂码头', defaultCurrency: 'CNY' },
  { value: 'TRUCKING_FEE', label: '🚛 出口国内拖车费 (TRUCKING_FEE)', badge: '国内拖车', defaultCurrency: 'CNY' },
  { value: 'CUSTOMS_FEE', label: '📄 出口报关行费用 (CUSTOMS_FEE)', badge: '报关报检', defaultCurrency: 'CNY' },
  { value: 'CLEARANCE_FEE', label: '🛃 目的港清关税费 (CLEARANCE_FEE)', badge: '海外清关', defaultCurrency: 'PHP' },
  { value: 'DEST_TRUCKING_FEE', label: '🚚 目的港送柜拖车费 (DEST_TRUCKING_FEE)', badge: '末端拖车', defaultCurrency: 'PHP' },
  { value: 'THC_OVERSTAY_FEE', label: '🔄 码头THC/超期滞箱费 (THC_OVERSTAY_FEE)', badge: '还柜异常', defaultCurrency: 'PHP' },
] as const;
