CREATE TYPE "AutoSubscriptionSource" AS ENUM (
    'CONTAINER_SAVE',
    'WAYBILL_BIND',
    'BATCH_WAYBILL_BIND'
);

CREATE TYPE "AutoSubscriptionClaimState" AS ENUM (
    'PENDING',
    'SUBMITTING',
    'SUBSCRIBED',
    'UNKNOWN',
    'REJECTED',
    'CANCELLED'
);

ALTER TABLE "Waybill"
    ADD COLUMN "containerTransportVersionId" TEXT;
ALTER TABLE "Waybill"
    ADD CONSTRAINT "Waybill_transport_version_requires_container_check"
    CHECK ("containerTransportVersionId" IS NULL OR "containerId" IS NOT NULL);

CREATE TABLE "ContainerTransportVersion" (
    "id" TEXT NOT NULL,
    "containerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "actualContainerNo" TEXT,
    "carrierCode" TEXT,
    "billOfLading" TEXT,
    "identitySealedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ContainerTransportVersion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ContainerTransportVersion_version_positive_check" CHECK ("version" > 0),
    CONSTRAINT "ContainerTransportVersion_sealed_identity_check" CHECK (
        "identitySealedAt" IS NULL OR (
            "actualContainerNo" IS NOT NULL AND btrim("actualContainerNo") <> '' AND
            "actualContainerNo" = upper(btrim("actualContainerNo")) AND
            "carrierCode" IS NOT NULL AND btrim("carrierCode") <> '' AND
            "carrierCode" = upper(btrim("carrierCode")) AND
            "billOfLading" IS NOT NULL AND btrim("billOfLading") <> '' AND
            "billOfLading" = upper(btrim("billOfLading"))
        )
    )
);

CREATE UNIQUE INDEX "ContainerTransportVersion_containerId_version_key"
    ON "ContainerTransportVersion"("containerId", "version");
CREATE UNIQUE INDEX "ContainerTransportVersion_id_containerId_key"
    ON "ContainerTransportVersion"("id", "containerId");
CREATE UNIQUE INDEX "ContainerTransportVersion_id_carrierCode_billOfLading_actualContainerNo_key"
    ON "ContainerTransportVersion"("id", "carrierCode", "billOfLading", "actualContainerNo");
CREATE UNIQUE INDEX "ContainerTransportVersion_carrierCode_billOfLading_actualContainerNo_key"
    ON "ContainerTransportVersion"("carrierCode", "billOfLading", "actualContainerNo");
CREATE INDEX "ContainerTransportVersion_actualContainerNo_idx"
    ON "ContainerTransportVersion"("actualContainerNo");

ALTER TABLE "ContainerTransportVersion"
    ADD CONSTRAINT "ContainerTransportVersion_containerId_fkey"
    FOREIGN KEY ("containerId") REFERENCES "ContainerMaster"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Waybill"
    ADD CONSTRAINT "Waybill_containerTransportVersionId_containerId_fkey"
    FOREIGN KEY ("containerTransportVersionId", "containerId")
    REFERENCES "ContainerTransportVersion"("id", "containerId")
    ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Waybill_containerTransportVersionId_idx"
    ON "Waybill"("containerTransportVersionId");

CREATE TABLE "ContainerAutoSubscriptionClaim" (
    "id" TEXT NOT NULL,
    "transportVersionId" TEXT NOT NULL,
    "carrierCode" TEXT NOT NULL,
    "billOfLading" TEXT NOT NULL,
    "actualContainerNo" TEXT NOT NULL,
    "authorizedSource" "AutoSubscriptionSource" NOT NULL,
    "authorizedById" TEXT NOT NULL,
    "authorizedRole" "UserRoleEnum" NOT NULL,
    "state" "AutoSubscriptionClaimState" NOT NULL DEFAULT 'PENDING',
    "subscriptionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ContainerAutoSubscriptionClaim_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ContainerAutoSubscriptionClaim_identity_canonical_check" CHECK (
        "carrierCode" <> '' AND "carrierCode" = upper(btrim("carrierCode")) AND
        "billOfLading" <> '' AND "billOfLading" = upper(btrim("billOfLading")) AND
        "actualContainerNo" <> '' AND "actualContainerNo" = upper(btrim("actualContainerNo")) AND
        "authorizedById" <> '' AND btrim("authorizedById") <> ''
    ),
    CONSTRAINT "ContainerAutoSubscriptionClaim_authorizedRole_check"
        CHECK ("authorizedRole" IN ('ADMIN', 'SALES')),
    CONSTRAINT "ContainerAutoSubscriptionClaim_subscribed_link_check"
        CHECK ("state" <> 'SUBSCRIBED' OR "subscriptionId" IS NOT NULL)
);

CREATE UNIQUE INDEX "ContainerAutoSubscriptionClaim_carrierCode_billOfLading_actualContainerNo_key"
    ON "ContainerAutoSubscriptionClaim"("carrierCode", "billOfLading", "actualContainerNo");
CREATE UNIQUE INDEX "ContainerAutoSubscriptionClaim_transportVersionId_carrierCode_billOfLading_actualContainerNo_key"
    ON "ContainerAutoSubscriptionClaim"("transportVersionId", "carrierCode", "billOfLading", "actualContainerNo");
CREATE INDEX "ContainerAutoSubscriptionClaim_state_createdAt_idx"
    ON "ContainerAutoSubscriptionClaim"("state", "createdAt");
CREATE INDEX "ContainerAutoSubscriptionClaim_subscriptionId_idx"
    ON "ContainerAutoSubscriptionClaim"("subscriptionId");

ALTER TABLE "ContainerAutoSubscriptionClaim"
    ADD CONSTRAINT "ContainerAutoSubscriptionClaim_transportVersionId_carrierCode_billOfLading_actualContainerNo_fkey"
    FOREIGN KEY ("transportVersionId", "carrierCode", "billOfLading", "actualContainerNo")
    REFERENCES "ContainerTransportVersion"("id", "carrierCode", "billOfLading", "actualContainerNo")
    ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ContainerAutoSubscriptionClaim"
    ADD CONSTRAINT "ContainerAutoSubscriptionClaim_subscriptionId_fkey"
    FOREIGN KEY ("subscriptionId") REFERENCES "OceanTrackingSubscription"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "guardContainerTransportVersion"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'container transport versions are durable history';
    END IF;

    IF OLD."id" IS DISTINCT FROM NEW."id" OR
       OLD."containerId" IS DISTINCT FROM NEW."containerId" OR
       OLD."version" IS DISTINCT FROM NEW."version" THEN
        RAISE EXCEPTION 'container transport version identity is immutable';
    END IF;

    IF OLD."identitySealedAt" IS NOT NULL AND (
        OLD."identitySealedAt" IS DISTINCT FROM NEW."identitySealedAt" OR
        OLD."actualContainerNo" IS DISTINCT FROM NEW."actualContainerNo" OR
        OLD."carrierCode" IS DISTINCT FROM NEW."carrierCode" OR
        OLD."billOfLading" IS DISTINCT FROM NEW."billOfLading"
    ) THEN
        RAISE EXCEPTION 'sealed container transport identity is immutable';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "ContainerTransportVersion_identity_guard"
    BEFORE UPDATE OR DELETE ON "ContainerTransportVersion"
    FOR EACH ROW EXECUTE FUNCTION "guardContainerTransportVersion"();

CREATE FUNCTION "guardContainerAutoSubscriptionClaim"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'automatic subscription claims are durable';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."state" <> 'PENDING' OR NEW."subscriptionId" IS NOT NULL THEN
            RAISE EXCEPTION 'automatic subscription claims must start pending';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM "ContainerTransportVersion"
            WHERE "id" = NEW."transportVersionId"
              AND "identitySealedAt" IS NOT NULL
              AND "carrierCode" = NEW."carrierCode"
              AND "billOfLading" = NEW."billOfLading"
              AND "actualContainerNo" = NEW."actualContainerNo"
        ) THEN
            RAISE EXCEPTION 'automatic subscription claim requires a sealed transport identity';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."id" IS DISTINCT FROM NEW."id" OR
       OLD."transportVersionId" IS DISTINCT FROM NEW."transportVersionId" OR
       OLD."carrierCode" IS DISTINCT FROM NEW."carrierCode" OR
       OLD."billOfLading" IS DISTINCT FROM NEW."billOfLading" OR
       OLD."actualContainerNo" IS DISTINCT FROM NEW."actualContainerNo" OR
       OLD."authorizedSource" IS DISTINCT FROM NEW."authorizedSource" OR
       OLD."authorizedById" IS DISTINCT FROM NEW."authorizedById" OR
       OLD."authorizedRole" IS DISTINCT FROM NEW."authorizedRole" OR
       OLD."createdAt" IS DISTINCT FROM NEW."createdAt" THEN
        RAISE EXCEPTION 'automatic subscription claim snapshot is immutable';
    END IF;

    IF OLD."subscriptionId" IS NOT NULL AND OLD."subscriptionId" IS DISTINCT FROM NEW."subscriptionId" THEN
        RAISE EXCEPTION 'automatic subscription claim link is immutable once set';
    END IF;
    IF NEW."subscriptionId" IS NOT NULL AND NEW."state" <> 'SUBSCRIBED' THEN
        RAISE EXCEPTION 'subscription link requires a confirmed subscription state';
    END IF;

    IF OLD."state" IS DISTINCT FROM NEW."state" AND NOT (
        (OLD."state" = 'PENDING' AND NEW."state" IN ('SUBMITTING', 'CANCELLED')) OR
        (OLD."state" = 'SUBMITTING' AND NEW."state" IN ('SUBSCRIBED', 'UNKNOWN', 'REJECTED')) OR
        (OLD."state" = 'UNKNOWN' AND NEW."state" = 'SUBSCRIBED' AND NEW."subscriptionId" IS NOT NULL)
    ) THEN
        RAISE EXCEPTION 'invalid automatic subscription claim transition';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "ContainerAutoSubscriptionClaim_durable_guard"
    BEFORE INSERT OR UPDATE OR DELETE ON "ContainerAutoSubscriptionClaim"
    FOR EACH ROW EXECUTE FUNCTION "guardContainerAutoSubscriptionClaim"();
