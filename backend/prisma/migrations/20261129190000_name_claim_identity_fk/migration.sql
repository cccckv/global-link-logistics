-- PostgreSQL truncated this foreign key to the same name as a unique index.
-- Rename the constraint in place, preserving the data and referential actions.
ALTER TABLE "ContainerAutoSubscriptionClaim"
    RENAME CONSTRAINT "ContainerAutoSubscriptionClaim_transportVersionId_carrierCode_b"
    TO "auto_claim_transport_identity_fk";
