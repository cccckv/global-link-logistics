import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--priority-region')) {
  throw new Error('Usage: import-ocean-ports.mjs [--priority-region]');
}
const priorityRegion = args[0] === '--priority-region';
// Trackingeyes uses separate directory codes for HK, MO and TW.
const priorityCountries = new Set(['CN', 'HK', 'MO', 'TW', 'BN', 'KH', 'ID', 'LA', 'MY', 'MM', 'PH', 'SG', 'TH', 'TL', 'VN']);
const source = new URL('./seed-data/ocean-ports.json', import.meta.url);
const ports = JSON.parse(await readFile(source, 'utf8'));
if (!Array.isArray(ports) || ports.some(port =>
  typeof port.portCode !== 'string' || !port.portCode || typeof port.portNameEn !== 'string' || !port.portNameEn ||
  (port.portName !== null && typeof port.portName !== 'string') ||
  (port.countryCd !== null && typeof port.countryCd !== 'string'))) {
  throw new Error('Invalid Trackingeyes port directory source');
}
if (new Set(ports.map(port => port.portCode)).size !== ports.length) throw new Error('Duplicate Trackingeyes port codes');
const codes = new Set(ports.map(port => port.portCode));
const coordinates = JSON.parse(await readFile(new URL('./seed-data/ocean-port-coordinates.json', import.meta.url), 'utf8'));
if (!Array.isArray(coordinates) || !coordinates.length || coordinates.some(row => !row || !codes.has(row.portCode) ||
  !Number.isFinite(row.latitude) || Math.abs(row.latitude) > 90 ||
  !Number.isFinite(row.longitude) || Math.abs(row.longitude) > 180 ||
  typeof row.coordinateSource !== 'string' || !row.coordinateSource.trim()) ||
  new Set(coordinates.map(row => row.portCode)).size !== coordinates.length) {
  throw new Error('Invalid ocean port coordinate seed');
}
const selectedPorts = priorityRegion ? ports.filter(port => priorityCountries.has(port.countryCd)) : ports;
const selectedCodes = new Map(selectedPorts.map(port => [port.portCode, port.countryCd]));
const selectedCoordinates = coordinates.filter(row => selectedCodes.has(row.portCode));

const prisma = new PrismaClient();
try {
  let imported = 0;
  for (let offset = 0; offset < selectedPorts.length; offset += 500) {
    const batch = selectedPorts.slice(offset, offset + 500).map(({ portCode, portNameEn, portName, countryCd }) => ({
      portCode, portNameEn, portName, countryCd,
    }));
    imported += (await prisma.oceanPort.createMany({ data: batch, skipDuplicates: true })).count;
  }
  console.log(`Trackingeyes port records in scope: ${selectedPorts.length}; newly imported: ${imported}`);
  let filled = 0;
  for (let offset = 0; offset < selectedCoordinates.length; offset += 200) {
    const updates = selectedCoordinates.slice(offset, offset + 200).map(({ portCode, latitude, longitude, coordinateSource }) =>
      prisma.oceanPort.updateMany({
        where: { portCode, latitude: null, longitude: null },
        data: { latitude, longitude, coordinateSource },
      }));
    filled += (await prisma.$transaction(updates)).reduce((sum, row) => sum + row.count, 0);
  }
  console.log(`Ocean port coordinates in scope: ${selectedCoordinates.length}; newly filled: ${filled}`);
} finally {
  await prisma.$disconnect();
}
