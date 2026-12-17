-- AlterTable
ALTER TABLE "ApiKey" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "refreshExpiresAt" TIMESTAMP(3),
ADD COLUMN     "refreshTokenHash" TEXT;

-- AlterTable
ALTER TABLE "OAuthApp" ADD COLUMN     "grantTypes" TEXT[] DEFAULT ARRAY['authorization_code', 'refresh_token']::TEXT[],
ADD COLUMN     "isDynamic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastUsedAt" TIMESTAMP(3),
ADD COLUMN     "responseTypes" TEXT[] DEFAULT ARRAY['code']::TEXT[],
ADD COLUMN     "tokenEndpointAuthMethod" TEXT NOT NULL DEFAULT 'none',
ALTER COLUMN "teamId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "OAuthCode" ADD COLUMN     "teamId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_refreshTokenHash_key" ON "ApiKey"("refreshTokenHash");
