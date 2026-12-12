export interface VietnameseBank {
  id: string;
  shortName: string;
  fullName: string;
  bin: string;
  color: string;
  textColor: string;
  code: string;
  logo: string;
}

export const VIETNAMESE_BANKS: VietnameseBank[] = [
  { id: 'vcb', shortName: 'Vietcombank', fullName: 'Ngân hàng TMCP Ngoại thương Việt Nam', bin: '970436', color: '#006B3E', textColor: '#FFFFFF', code: 'VCB', logo: 'https://api.vietqr.io/img/VCB.png' },
  { id: 'icb', shortName: 'VietinBank', fullName: 'Ngân hàng TMCP Công thương Việt Nam', bin: '970415', color: '#005993', textColor: '#FFFFFF', code: 'CTG', logo: 'https://api.vietqr.io/img/ICB.png' },
  { id: 'bidv', shortName: 'BIDV', fullName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam', bin: '970418', color: '#005A9C', textColor: '#FFFFFF', code: 'BIDV', logo: 'https://api.vietqr.io/img/BIDV.png' },
  { id: 'vba', shortName: 'Agribank', fullName: 'Ngân hàng Nông nghiệp và Phát triển Nông thôn VN', bin: '970405', color: '#9C1C23', textColor: '#FFFFFF', code: 'AGR', logo: 'https://api.vietqr.io/img/VBA.png' },
  { id: 'tcb', shortName: 'Techcombank', fullName: 'Ngân hàng TMCP Kỹ thương Việt Nam', bin: '970407', color: '#C8102E', textColor: '#FFFFFF', code: 'TCB', logo: 'https://api.vietqr.io/img/TCB.png' },
  { id: 'mb', shortName: 'MB Bank', fullName: 'Ngân hàng TMCP Quân đội', bin: '970422', color: '#141ED2', textColor: '#FFFFFF', code: 'MB', logo: 'https://api.vietqr.io/img/MB.png' },
  { id: 'acb', shortName: 'ACB', fullName: 'Ngân hàng TMCP Á Châu', bin: '970416', color: '#0066B3', textColor: '#FFFFFF', code: 'ACB', logo: 'https://api.vietqr.io/img/ACB.png' },
  { id: 'vpb', shortName: 'VPBank', fullName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng', bin: '970432', color: '#009E49', textColor: '#FFFFFF', code: 'VPB', logo: 'https://api.vietqr.io/img/VPB.png' },
  { id: 'stb', shortName: 'Sacombank', fullName: 'Ngân hàng TMCP Sài Gòn Thương Tín', bin: '970403', color: '#004B91', textColor: '#FFFFFF', code: 'STB', logo: 'https://api.vietqr.io/img/STB.png' },
  { id: 'tpb', shortName: 'TPBank', fullName: 'Ngân hàng TMCP Tiên Phong', bin: '970423', color: '#632A7B', textColor: '#FFFFFF', code: 'TPB', logo: 'https://api.vietqr.io/img/TPB.png' },
  { id: 'hdb', shortName: 'HDBank', fullName: 'Ngân hàng TMCP Phát triển TP.HCM', bin: '970437', color: '#D71920', textColor: '#FFFFFF', code: 'HDB', logo: 'https://api.vietqr.io/img/HDB.png' },
  { id: 'shb', shortName: 'SHB', fullName: 'Ngân hàng TMCP Sài Gòn - Hà Nội', bin: '970443', color: '#F37021', textColor: '#FFFFFF', code: 'SHB', logo: 'https://api.vietqr.io/img/SHB.png' },
  { id: 'vib', shortName: 'VIB', fullName: 'Ngân hàng TMCP Quốc tế Việt Nam', bin: '970441', color: '#00529B', textColor: '#FFFFFF', code: 'VIB', logo: 'https://api.vietqr.io/img/VIB.png' },
  { id: 'seab', shortName: 'SeABank', fullName: 'Ngân hàng TMCP Đông Nam Á', bin: '970440', color: '#D31E25', textColor: '#FFFFFF', code: 'SSB', logo: 'https://api.vietqr.io/img/SEAB.png' },
  { id: 'msb', shortName: 'MSB', fullName: 'Ngân hàng TMCP Hàng Hải Việt Nam', bin: '970426', color: '#E31837', textColor: '#FFFFFF', code: 'MSB', logo: 'https://api.vietqr.io/img/MSB.png' },
  { id: 'lpb', shortName: 'LienVietPostBank', fullName: 'Ngân hàng TMCP Lộc Phát Việt Nam (LPBank)', bin: '970449', color: '#F4A900', textColor: '#111827', code: 'LPB', logo: 'https://api.vietqr.io/img/LPB.png' },
  { id: 'ocb', shortName: 'OCB', fullName: 'Ngân hàng TMCP Phương Đông', bin: '970448', color: '#008C45', textColor: '#FFFFFF', code: 'OCB', logo: 'https://api.vietqr.io/img/OCB.png' },
  { id: 'eib', shortName: 'Eximbank', fullName: 'Ngân hàng TMCP Xuất Nhập Khẩu Việt Nam', bin: '970431', color: '#0055A5', textColor: '#FFFFFF', code: 'EIB', logo: 'https://api.vietqr.io/img/EIB.png' },
  { id: 'scb', shortName: 'SCB', fullName: 'Ngân hàng TMCP Sài Gòn', bin: '970429', color: '#00558F', textColor: '#FFFFFF', code: 'SCB', logo: 'https://api.vietqr.io/img/SCB.png' },
  { id: 'ncb', shortName: 'NCB', fullName: 'Ngân hàng TMCP Quốc Dân', bin: '970419', color: '#0056A6', textColor: '#FFFFFF', code: 'NCB', logo: 'https://api.vietqr.io/img/NCB.png' },
  { id: 'abb', shortName: 'ABBANK', fullName: 'Ngân hàng TMCP An Bình', bin: '970425', color: '#009688', textColor: '#FFFFFF', code: 'ABB', logo: 'https://api.vietqr.io/img/ABB.png' },
  { id: 'bab', shortName: 'Bac A Bank', fullName: 'Ngân hàng TMCP Bắc Á', bin: '970409', color: '#D99B00', textColor: '#FFFFFF', code: 'BAB', logo: 'https://api.vietqr.io/img/BAB.png' },
  { id: 'bvb', shortName: 'BaoVietBank', fullName: 'Ngân hàng TMCP Bảo Việt', bin: '970438', color: '#0062AD', textColor: '#FFFFFF', code: 'BVB', logo: 'https://api.vietqr.io/img/BVB.png' },
  { id: 'vccb', shortName: 'BVBank', fullName: 'Ngân hàng TMCP Bản Việt', bin: '970454', color: '#1E40AF', textColor: '#FFFFFF', code: 'VCCB', logo: 'https://api.vietqr.io/img/VCCB.png' },
  { id: 'vietbank', shortName: 'VietBank', fullName: 'Ngân hàng TMCP Việt Nam Thương Tín', bin: '970433', color: '#005B9A', textColor: '#FFFFFF', code: 'VIETBANK', logo: 'https://api.vietqr.io/img/VIETBANK.png' },
  { id: 'klb', shortName: 'KienLongBank', fullName: 'Ngân hàng TMCP Kiên Long', bin: '970452', color: '#0072BC', textColor: '#FFFFFF', code: 'KLB', logo: 'https://api.vietqr.io/img/KLB.png' },
  { id: 'pgb', shortName: 'PGBank', fullName: 'Ngân hàng TMCP Thịnh vượng và Phát triển', bin: '970430', color: '#E11D48', textColor: '#FFFFFF', code: 'PGB', logo: 'https://api.vietqr.io/img/PGB.png' },
  { id: 'sgicb', shortName: 'Saigonbank', fullName: 'Ngân hàng TMCP Sài Gòn Công Thương', bin: '970400', color: '#006838', textColor: '#FFFFFF', code: 'SGB', logo: 'https://api.vietqr.io/img/SGICB.png' },
  { id: 'nab', shortName: 'Nam A Bank', fullName: 'Ngân hàng TMCP Nam Á', bin: '970428', color: '#0054A6', textColor: '#FFFFFF', code: 'NAB', logo: 'https://api.vietqr.io/img/NAB.png' },
  { id: 'vab', shortName: 'Viet A Bank', fullName: 'Ngân hàng TMCP Việt Á', bin: '970427', color: '#0062A8', textColor: '#FFFFFF', code: 'VAB', logo: 'https://api.vietqr.io/img/VAB.png' },
  { id: 'gpb', shortName: 'GPBank', fullName: 'Ngân hàng TM TNHH MTV Dầu Khí Toàn Cầu', bin: '970408', color: '#0284C7', textColor: '#FFFFFF', code: 'GPB', logo: 'https://api.vietqr.io/img/GPB.png' },
  { id: 'cbb', shortName: 'CBBank', fullName: 'Ngân hàng TM TNHH MTV Xây dựng Việt Nam', bin: '970444', color: '#0369A1', textColor: '#FFFFFF', code: 'CBB', logo: 'https://api.vietqr.io/img/CBB.png' },
  { id: 'oceanbank', shortName: 'OceanBank', fullName: 'Ngân hàng TM TNHH MTV Đại Dương', bin: '970414', color: '#0EA5E9', textColor: '#FFFFFF', code: 'OCEANBANK', logo: 'https://api.vietqr.io/img/OCEANBANK.png' },
  { id: 'dob', shortName: 'Dong A Bank', fullName: 'Ngân hàng TMCP Đông Á', bin: '970406', color: '#004A99', textColor: '#FFFFFF', code: 'DOB', logo: 'https://api.vietqr.io/img/DOB.png' },
  { id: 'pvcb', shortName: 'PVcomBank', fullName: 'Ngân hàng TMCP Đại Chúng Việt Nam', bin: '970412', color: '#F59E0B', textColor: '#111827', code: 'PVCB', logo: 'https://api.vietqr.io/img/PVCB.png' },
  { id: 'uob', shortName: 'UOB', fullName: 'Ngân hàng United Overseas Bank Việt Nam', bin: '970458', color: '#00377B', textColor: '#FFFFFF', code: 'UOB', logo: 'https://api.vietqr.io/img/UOB.png' },
  { id: 'hsbc', shortName: 'HSBC', fullName: 'Ngân hàng TNHH MTV HSBC Việt Nam', bin: '458761', color: '#DB0011', textColor: '#FFFFFF', code: 'HSBC', logo: 'https://api.vietqr.io/img/HSBC.png' },
  { id: 'scvn', shortName: 'Standard Chartered', fullName: 'Ngân hàng TNHH MTV Standard Chartered VN', bin: '970410', color: '#0072AA', textColor: '#FFFFFF', code: 'SCVN', logo: 'https://api.vietqr.io/img/SCVN.png' },
  { id: 'citibank', shortName: 'Citibank', fullName: 'Ngân hàng Citibank N.A. Việt Nam', bin: '533948', color: '#003B70', textColor: '#FFFFFF', code: 'CITIBANK', logo: 'https://api.vietqr.io/img/CITIBANK.png' },
  { id: 'shbv', shortName: 'Shinhan', fullName: 'Ngân hàng TNHH MTV Shinhan Việt Nam', bin: '970424', color: '#0046FF', textColor: '#FFFFFF', code: 'SHBVN', logo: 'https://api.vietqr.io/img/SHBVN.png' },
  { id: 'wvn', shortName: 'Woori', fullName: 'Ngân hàng TNHH MTV Woori Việt Nam', bin: '970457', color: '#0067AC', textColor: '#FFFFFF', code: 'WVN', logo: 'https://api.vietqr.io/img/WVN.png' },
  { id: 'kbank', shortName: 'KBank', fullName: 'Ngân hàng Đại chúng TNHH Kasikornbank', bin: '668888', color: '#138F2D', textColor: '#FFFFFF', code: 'KBANK', logo: 'https://api.vietqr.io/img/KBANK.png' },
  { id: 'cimb', shortName: 'CIMB', fullName: 'Ngân hàng TNHH MTV CIMB Việt Nam', bin: '422589', color: '#790008', textColor: '#FFFFFF', code: 'CIMB', logo: 'https://api.vietqr.io/img/CIMB.png' },
  { id: 'jcb', shortName: 'JCB', fullName: 'Thẻ thanh toán quốc tế JCB', bin: '356000', color: '#0F4C81', textColor: '#FFFFFF', code: 'JCB', logo: 'https://api.vietqr.io/img/VRB.png' },
  { id: 'cake', shortName: 'CAKE', fullName: 'Ngân hàng số CAKE by VPBank', bin: '546034', color: '#FF2D87', textColor: '#FFFFFF', code: 'CAKE', logo: 'https://api.vietqr.io/img/CAKE.png' },
  { id: 'timo', shortName: 'Timo', fullName: 'Ngân hàng số Timo by BVBank', bin: '963388', color: '#4B286D', textColor: '#FFFFFF', code: 'TIMO', logo: 'https://api.vietqr.io/img/TIMO.png' },
  { id: 'momo', shortName: 'Ví MoMo', fullName: 'Ví điện tử MoMo (M_Service)', bin: '971005', color: '#A50064', textColor: '#FFFFFF', code: 'MOMO', logo: 'https://cdn.haitrieu.com/wp-content/uploads/2022/10/Logo-MoMo-Circle.png' },
  { id: 'zalopay', shortName: 'ZaloPay', fullName: 'Ví điện tử ZaloPay (Zion)', bin: '971011', color: '#0068FF', textColor: '#FFFFFF', code: 'ZALOPAY', logo: 'https://cdn.haitrieu.com/wp-content/uploads/2022/10/Logo-ZaloPay-Square.png' },
  { id: 'viettelmoney', shortName: 'Viettel Money', fullName: 'Hệ sinh thái tài chính số Viettel Money', bin: '971005', color: '#EE0033', textColor: '#FFFFFF', code: 'VTMONEY', logo: 'https://api.vietqr.io/img/VTLMONEY.png' },
];

const EXTRA_WALLETS: VietnameseBank[] = VIETNAMESE_BANKS.filter((b) =>
  ['momo', 'zalopay', 'viettelmoney', 'jcb'].includes(b.id)
);

let cachedApiBanks: VietnameseBank[] | null = null;

interface VietQRBankRaw {
  id: number | string;
  name: string;
  code: string;
  bin: string;
  shortName?: string;
  short_name?: string;
  logo?: string;
}

export async function fetchVietnameseBanks(): Promise<VietnameseBank[]> {
  if (cachedApiBanks && cachedApiBanks.length > 0) {
    return cachedApiBanks;
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch('https://api.vietqr.io/v2/banks', {
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (!res.ok) throw new Error('VietQR API error');
    const json = (await res.json()) as { code?: string; data?: VietQRBankRaw[] };
    if (!Array.isArray(json.data) || json.data.length === 0) {
      throw new Error('Empty VietQR bank list');
    }

    const mapped: VietnameseBank[] = json.data.map((item) => {
      const code = (item.code || '').toUpperCase();
      const shortName = item.shortName || item.short_name || item.name || code;
      const fallback = VIETNAMESE_BANKS.find(
        (b) => b.code.toUpperCase() === code || b.bin === item.bin
      );
      return {
        id: fallback?.id || `vqr-${code.toLowerCase()}-${item.id}`,
        shortName,
        fullName: item.name || shortName,
        bin: item.bin || fallback?.bin || '',
        color: fallback?.color || '#1d4ed8',
        textColor: fallback?.textColor || '#FFFFFF',
        code,
        logo: item.logo || fallback?.logo || `https://api.vietqr.io/img/${code}.png`,
      };
    });

    // Ensure MoMo, ZaloPay, Viettel Money, JCB are always present even if omitted from VietQR bank array
    for (const extra of EXTRA_WALLETS) {
      const exists = mapped.some(
        (m) =>
          m.code.toUpperCase() === extra.code.toUpperCase() ||
          m.shortName.toLowerCase().includes(extra.shortName.toLowerCase())
      );
      if (!exists) {
        mapped.push(extra);
      }
    }

    cachedApiBanks = mapped;
    return mapped;
  } catch {
    return VIETNAMESE_BANKS;
  }
}
