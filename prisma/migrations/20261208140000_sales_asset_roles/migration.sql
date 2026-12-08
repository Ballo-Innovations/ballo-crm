-- Committee roles a piece of proof material is written for (role briefs). Empty: anyone.
ALTER TABLE "SalesAsset" ADD COLUMN "roles" "CommitteeRole"[] DEFAULT ARRAY[]::"CommitteeRole"[];
