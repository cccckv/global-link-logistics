import { DESTINATION_COUNTRIES, ORIGIN_PORTS } from '../logistics-dictionary';
import type { GeoPoint } from './geometry';

export type VerifiedPort = {
  readonly id: string;
  readonly name: string;
  readonly country: 'CN' | 'PH';
  readonly area: string;
  readonly coordinates: GeoPoint;
  readonly aliases: readonly string[];
  readonly officialCodes: readonly string[];
  readonly source: { readonly url: string; readonly reference: string; readonly accessedOn: string };
};

const WPI_QUERY = 'https://gis.unocha.org/server/rest/services/Hosted/global_world_seaport_index_202511/FeatureServer/0/query';
const ACCESSED_ON = '2026-11-28';

function wpi(index: number, area: string): VerifiedPort['source'] {
  return {
    url: `${WPI_QUERY}?where=index_no%3D${index}&outFields=index_no,port_name,country,latitude,longitude&returnGeometry=false&f=json`,
    reference: `NGA World Port Index (UN OCHA November 2025 mirror), ${index} ${area}`,
    accessedOn: ACCESSED_ON,
  };
}

export const VERIFIED_PORTS: readonly VerifiedPort[] = [
  {
    id: 'cn-nansha', name: '广州南沙港', country: 'CN', area: 'Nansha Gangqu alongside reference point',
    coordinates: { latitude: 22 + 38.366 / 60, longitude: 113 + 40.998 / 60 },
    aliases: ['南沙港', '南沙', 'Nansha', 'Nansha Port'], officialCodes: ['CNNSA'],
    source: {
      url: 'https://msi.admiralty.co.uk/NoticesToMariners/DownloadFile?batchId=5b46baf6-1e43-4611-a143-9fa846fe5954&fileName=23snii25.pdf&frequency=Weekly&mimeType=application%2Fpdf',
      reference: 'UK Hydrographic Office Notice 2408(P)/25, section 2, first alongside point', accessedOn: ACCESSED_ON,
    },
  },
  {
    id: 'cn-xiamen', name: '厦门港', country: 'CN', area: 'XIAMEN',
    coordinates: { latitude: 24.45, longitude: 118.066667 }, aliases: ['厦门', 'Xiamen'], officialCodes: ['CNXMN'], source: wpi(57870, 'XIAMEN'),
  },
  {
    id: 'cn-shekou', name: '深圳蛇口港', country: 'CN', area: 'SHEKOU',
    coordinates: { latitude: 22.466667, longitude: 113.866667 }, aliases: ['蛇口港', '蛇口', 'Shekou'], officialCodes: ['CNSHK'], source: wpi(57777, 'SHEKOU'),
  },
  {
    id: 'cn-yantian', name: '深圳盐田港', country: 'CN', area: 'YANTIAN',
    coordinates: { latitude: 22.583333, longitude: 114.266667 }, aliases: ['盐田港', '盐田', 'Yantian'], officialCodes: ['CNYTN'], source: wpi(57857, 'YANTIAN'),
  },
  {
    id: 'cn-ningbo', name: '宁波港', country: 'CN', area: 'Ningbo-Zhoushan Port, Beilun second container terminal waterfront',
    coordinates: { latitude: 29 + 56 / 60 + 58.1 / 3600, longitude: 121 + 49 / 60 + 54 / 3600 },
    aliases: ['宁波舟山港', 'Ningbo', 'Ningbo-Zhoushan Port'], officialCodes: ['CNNGB'],
    source: {
      url: 'https://www.zj.msa.gov.cn/ZJ/wszw/bmcx/hsskcx/hxtg/202609/t20260902_20902.html',
      reference: 'Zhejiang Maritime Safety Administration, 浙航通〔2026〕1000号, point ① (CGCS2000)', accessedOn: ACCESSED_ON,
    },
  },
  {
    id: 'cn-tianjin', name: '天津港', country: 'CN', area: 'TIANJIN XIN GANG',
    coordinates: { latitude: 38.966667, longitude: 117.833333 }, aliases: ['天津新港', 'Tianjin', 'Tianjin Xin Gang'], officialCodes: ['CNTXG'], source: wpi(60190, 'TIANJIN XIN GANG'),
  },
  {
    id: 'cn-shanghai', name: '上海港', country: 'CN', area: 'SHANGHAI',
    coordinates: { latitude: 31.216667, longitude: 121.5 }, aliases: ['上海', 'Shanghai'], officialCodes: ['CNSHA'], source: wpi(59970, 'SHANGHAI'),
  },
  {
    id: 'cn-qingdao', name: '青岛港', country: 'CN', area: 'QINGDAO GANG',
    coordinates: { latitude: 36.033333, longitude: 120.266667 }, aliases: ['青岛', 'Qingdao'], officialCodes: ['CNTAO'], source: wpi(60140, 'QINGDAO GANG'),
  },
  {
    id: 'ph-manila-south', name: '马尼拉南港', country: 'PH', area: 'MANILA, S. HARBOR (PSMSL 145 / GLOSS 73)',
    coordinates: { latitude: 14.583333, longitude: 120.966667 }, aliases: ['Manila South Harbor', 'Manila South Harbour'], officialCodes: ['PHMNS'],
    source: {
      url: 'https://www.psmsl.org/data/obtaining/stations/145.php',
      reference: 'PSMSL station 145 “MANILA, S. HARBOR”; IOC GLOSS 73 catalog cross-check', accessedOn: ACCESSED_ON,
    },
  },
  {
    id: 'ph-manila-north', name: '马尼拉北港', country: 'PH', area: 'Manila North Harbor entrance beacon',
    coordinates: { latitude: 14 + 37 / 60 + 4 / 3600, longitude: 120 + 56 / 60 + 38 / 3600 },
    aliases: ['Manila North Harbor', 'Manila North Harbour'], officialCodes: ['PHMNN'],
    source: {
      url: 'https://namria.gov.ph/jdownloads/Notice%20to%20Mariners/11_NM_November_2020.pdf',
      reference: 'NAMRIA Notice to Mariners, Nov 2020, light 0059 F2670.8, Manila North Harbor Entrance (WGS84)', accessedOn: ACCESSED_ON,
    },
  },
];

function portKey(text: string): string {
  return text.trim().toLowerCase();
}

const aliasIndex = new Map(VERIFIED_PORTS.flatMap((port) =>
  [port.name, ...port.aliases, ...port.officialCodes].map((alias) => [portKey(alias), port] as const),
));
const ambiguousNames = ['马尼拉', '马尼拉港', 'Manila', 'Port of Manila', '巴生港', 'Port Klang', 'Klang', '深圳港', 'Shenzhen'];
const ambiguousKeys = new Set(ambiguousNames.map(portKey));
export const UNRESOLVED_PORTS: readonly string[] = [...new Set([
  ...ORIGIN_PORTS,
  ...DESTINATION_COUNTRIES.flatMap(({ defaultPort, ports }) => [defaultPort, ...ports]),
  ...ambiguousNames,
])].filter((name) => !aliasIndex.has(portKey(name)));
const unresolvedKeys = new Set(UNRESOLVED_PORTS.map(portKey));

export type PortResolution =
  | { readonly kind: 'verified'; readonly port: VerifiedPort }
  | { readonly kind: 'unresolved'; readonly reason: 'ambiguous' | 'unverified' | 'unknown' | 'missing' };

export function resolvePort(value: unknown): PortResolution {
  if (typeof value !== 'string' || !value.trim()) return { kind: 'unresolved', reason: 'missing' };
  const key = portKey(value);
  const port = aliasIndex.get(key);
  if (port) return { kind: 'verified', port };
  return { kind: 'unresolved', reason: ambiguousKeys.has(key) ? 'ambiguous' : unresolvedKeys.has(key) ? 'unverified' : 'unknown' };
}
