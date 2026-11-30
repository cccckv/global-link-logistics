ALTER TABLE "OceanPort"
    ADD COLUMN "latitude" DOUBLE PRECISION,
    ADD COLUMN "longitude" DOUBLE PRECISION,
    ADD COLUMN "coordinateSource" TEXT,
    ADD CONSTRAINT "OceanPort_coordinate_pair_check" CHECK (
        ("latitude" IS NULL AND "longitude" IS NULL AND "coordinateSource" IS NULL)
        OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL
            AND "coordinateSource" IS NOT NULL AND btrim("coordinateSource") <> ''
            AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
    );
