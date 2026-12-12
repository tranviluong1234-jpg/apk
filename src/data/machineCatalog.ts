export interface MachineCatalogEntry {
  id: string;
  name: string;
  category: 'giày da' | 'dây nịt' | 'ba lô' | 'in nhiệt' | 'chặt' | 'dập';
  price: number;
  warranty: string;
  imageUrl?: string;
  keywords: string[];
  description: string;
}

export const MACHINE_CATALOG: MachineCatalogEntry[] = [
  {
    id: 'mc-may-ba-lo',
    name: 'Máy may trụ 1 kim cào bơi may ba lô túi xách',
    category: 'ba lô',
    price: 7500000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_postbed_sewing_1796673001911.jpg',
    keywords: ['ba lô', 'balo', 'túi xách', 'may trụ', 'máy may', 'cào bơi'],
    description: 'Chuyên may góc cong ba lô, cặp da, túi xách, vải bố dày, đường chỉ đều đẹp.',
  },
  {
    id: 'mc-go-mui-giay',
    name: 'Máy gò mũi giày chuyên dụng',
    category: 'giày da',
    price: 3000000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_toe_lasting_1796673002530.jpg',
    keywords: ['gò mũi', 'go mui', 'giày da', 'giay da', 'mũi giày', 'máy gò'],
    description: 'Gò ôm phom mũi giày tây, giày nữ, chỉnh nhiệt chuẩn không nhăn da.',
  },
  {
    id: 'mc-chat-da',
    name: 'Máy chặt da thủy lực 20 tấn',
    category: 'chặt',
    price: 5000000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_hydraulic_cutter_1796673001216.jpg',
    keywords: ['chặt', 'chat', 'chặt da', 'máy chặt', 'thủy lực'],
    description: 'Chuyên chặt rập giày da, ba lô, túi xách, dây nịt, lực ép ổn định, tiết kiệm điện.',
  },
  {
    id: 'mc-dap-logo',
    name: 'Máy in ép logo nhiệt lên da & túi xách',
    category: 'dập',
    price: 3200000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_logo_embosser_1796673001849.jpg',
    keywords: ['in logo', 'máy in logo', 'dập logo', 'ép logo', 'dap', 'ép nhiệt'],
    description: 'In nhũ vàng/bạc và dập nổi/lún logo thương hiệu lên da bò, ví, ba lô, túi xách.',
  },
  {
    id: 'mc-may-giay-da',
    name: 'Máy may 1 kim cào bơi chân vịt bước may giày da',
    category: 'giày da',
    price: 6800000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_postbed_sewing_1796673001911.jpg',
    keywords: ['máy may giày', 'may giay da', 'chân vịt bước', 'cào bơi', 'máy may'],
    description: 'Chuyên may quai giày da, đường chỉ dày dặn, mô tơ liền trục chạy êm.',
  },
  {
    id: 'mc-go-got-giay',
    name: 'Máy gò gót giày nóng lạnh',
    category: 'giày da',
    price: 2000000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_toe_lasting_1796673002530.jpg',
    keywords: ['gò gót', 'go got', 'gót giày', 'giay'],
    description: 'Định hình gót giày nhanh, ép sát đế, phù hợp xưởng giày da vừa và nhỏ.',
  },
  {
    id: 'mc-lang-da',
    name: 'Máy lạng mép da công nghiệp',
    category: 'ba lô',
    price: 5600000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_hydraulic_cutter_1796673001216.jpg',
    keywords: ['lạng da', 'lang da', 'bào da', 'mép da', 'ba lô', 'giày da'],
    description: 'Lạng mỏng mép da trước khi gập viền may túi xách, ví da và quai giày.',
  },
  {
    id: 'mc-mai-de-giay',
    name: 'Máy mài đế giày công nghiệp',
    category: 'giày da',
    price: 3500000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_toe_lasting_1796673002530.jpg',
    keywords: ['mài đế', 'mai de', 'mài giày', 'đế giày'],
    description: 'Mài nhám bề mặt đế cao su/da giúp bám keo siêu chắc, có hút bụi.',
  },
  {
    id: 'mc-lan-keo',
    name: 'Máy lăn keo sữa / keo vàng',
    category: 'giày da',
    price: 4200000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_hydraulic_cutter_1796673001216.jpg',
    keywords: ['lăn keo', 'lan keo', 'bôi keo', 'quét keo'],
    description: 'Lăn keo đều mặt da giày, dây nịt và quai ba lô, không hao keo.',
  },
  {
    id: 'mc-ep-day-nit',
    name: 'Máy dập lỗ & ép viền dây nịt',
    category: 'dây nịt',
    price: 4800000,
    warranty: '12 tháng',
    imageUrl: '/src/assets/images/machine_logo_embosser_1796673001849.jpg',
    keywords: ['dây nịt', 'day nit', 'thắt lưng', 'đục lỗ', 'dập'],
    description: 'Dập hàng loạt lỗ dây nịt, bo viền dây da sắc nét, thay khuôn nhanh.',
  },
  {
    id: 'mc-in-nhiet',
    name: 'Máy in nhiệt đơn hàng Bluetooth 80mm / 100x150mm',
    category: 'in nhiệt',
    price: 1450000,
    warranty: '12 tháng',
    keywords: ['in nhiệt', 'in nhiet', 'máy in', 'bluetooth', 'xprinter'],
    description: 'In phiếu bán hàng & tem vận chuyển không cần mực, kết nối Bluetooth không dây.',
  },
];

export function searchMachineCatalog(query: string): MachineCatalogEntry[] {
  const norm = query
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();
  return MACHINE_CATALOG.filter(
    (m) =>
      norm.includes(
        m.category
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
      ) ||
      m.keywords.some((kw) =>
        norm.includes(
          kw
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd')
        )
      )
  );
}

export function suggestMachineComboOffline(query: string): string {
  const norm = query
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();

  if (norm.includes('giay')) {
    const items = MACHINE_CATALOG.filter((m) => m.category === 'giày da' || m.category === 'chặt');
    const sum = items.reduce((s, x) => s + x.price, 0);
    return `Gợi ý Combo Xưởng Giày Da (dữ liệu nội bộ, không tốn API Key):\n${items
      .map((m) => `• ${m.name}: ${m.price.toLocaleString('vi-VN')} đ (${m.description})`)
      .join('\n')}\n→ Tổng combo tham khảo: ${sum.toLocaleString('vi-VN')} đ (bảo hành 12 tháng).`;
  }

  if (norm.includes('day nit') || norm.includes('that lung')) {
    const items = MACHINE_CATALOG.filter(
      (m) => m.category === 'dây nịt' || m.category === 'chặt' || m.category === 'dập'
    );
    return `Gợi ý Combo Làm Dây Nịt / Ví Da:\n${items
      .map((m) => `• ${m.name}: ${m.price.toLocaleString('vi-VN')} đ`)
      .join('\n')}`;
  }

  if (norm.includes('ba lo') || norm.includes('balo') || norm.includes('tui')) {
    const items = MACHINE_CATALOG.filter(
      (m) => m.category === 'ba lô' || m.category === 'chặt' || m.category === 'in nhiệt'
    );
    return `Gợi ý Combo Xưởng Ba Lô / Túi Xách:\n${items
      .map((m) => `• ${m.name}: ${m.price.toLocaleString('vi-VN')} đ`)
      .join('\n')}`;
  }

  return `Danh mục máy có sẵn tại VĨ LƯƠNG BUSINESS:\n${MACHINE_CATALOG.map(
    (m) => `• ${m.name} (${m.category}): ${m.price.toLocaleString('vi-VN')} đ`
  ).join('\n')}`;
}
