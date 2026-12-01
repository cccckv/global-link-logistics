INSERT INTO "OceanPort" ("portCode", "portNameEn", "portName", "countryCd", "latitude", "longitude", "coordinateSource", "updatedAt")
VALUES (
  'CNSTG',
  'GUANGAO PORT,SHANTOU (CN)',
  '广澳港,汕头',
  'CN',
  23.35,
  116.729,
  'UN/LOCODE CNSTG / Shantou Guangao port reference; Trackingeyes push name GUANGAO PORT,SHANTOU (CN)',
  CURRENT_TIMESTAMP
)
ON CONFLICT ("portCode") DO UPDATE SET
  "portNameEn" = EXCLUDED."portNameEn",
  "portName" = EXCLUDED."portName",
  "countryCd" = EXCLUDED."countryCd",
  "latitude" = EXCLUDED."latitude",
  "longitude" = EXCLUDED."longitude",
  "coordinateSource" = EXCLUDED."coordinateSource",
  "updatedAt" = CURRENT_TIMESTAMP;
