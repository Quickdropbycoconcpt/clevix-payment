import { MigrationInterface, QueryRunner } from 'typeorm';

export class KycVerifications1797433213976 implements MigrationInterface {
  name = 'KycVerifications1797433213976';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."kyc_verifications_environment_enum" AS ENUM('TEST', 'LIVE')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."kyc_verifications_type_enum" AS ENUM('BVN', 'NIN', 'BVN_IMAGE_MATCH', 'STATIC_ACCOUNT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."kyc_verifications_status_enum" AS ENUM('SUCCESS', 'FAILED', 'MISMATCH')`,
    );
    await queryRunner.query(
      `CREATE TABLE "kyc_verifications" ("businessId" uuid NOT NULL, "environment" "public"."kyc_verifications_environment_enum" NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "kycVerificationId" uuid NOT NULL DEFAULT uuid_generate_v4(), "type" "public"."kyc_verifications_type_enum" NOT NULL, "status" "public"."kyc_verifications_status_enum" NOT NULL, "provider" character varying NOT NULL, "bvn" character varying, "nin" character varying, "reference" character varying, "providerHttpStatus" integer, "providerCode" character varying, "providerMessage" text, "providerResponse" jsonb, "firstName" character varying, "lastName" character varying, "middleName" character varying, "dateOfBirth" character varying, "phoneNumber" character varying, "confidence" double precision, CONSTRAINT "PK_5f5a983aa19262ae2cac2fbad98" PRIMARY KEY ("kycVerificationId"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5504bb1083fcad9dea606506e5" ON "kyc_verifications" ("businessId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7e82dad55f511372e09b610625" ON "kyc_verifications" ("bvn") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_eeffd817ae546e1a1de2e2bdaf" ON "kyc_verifications" ("nin") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_eeffd817ae546e1a1de2e2bdaf"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_7e82dad55f511372e09b610625"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5504bb1083fcad9dea606506e5"`,
    );
    await queryRunner.query(`DROP TABLE "kyc_verifications"`);
    await queryRunner.query(
      `DROP TYPE "public"."kyc_verifications_status_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."kyc_verifications_type_enum"`);
    await queryRunner.query(
      `DROP TYPE "public"."kyc_verifications_environment_enum"`,
    );
  }
}
