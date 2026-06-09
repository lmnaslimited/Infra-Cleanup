import { Logger } from "winston";
import { DockerGatewayClient } from "../docker-gateway-client.js";
import { fnFormatAxiosError } from "../portainer-client.js";
import { AppConfig, Candidate, CleanupReport, DockerImage, ResourceRecord } from "../types.js";
import { fnIsDanglingImage, fnIsImageSafeToDelete, fnNormalizeImageId } from "../safety/validator.js";

// Shorten Docker image IDs for readable tables and reports.
function fnShortId(iLsId?: string): string {
  return iLsId?.replace(/^sha256:/, "").slice(0, 12) ?? "";
}

// Convert Docker image metadata into the shared report row shape.
function fnToRecord(iImage: DockerImage, iLsReason?: string): ResourceRecord {
  return {
    id: fnShortId(iImage.Id),
    name: iImage.RepoTags?.join(", ") || "<none>",
    repoTags: iImage.RepoTags?.join(", ") || "<none>",
    size: iImage.Size,
    created: iImage.Created,
    reason: iLsReason,
    labels: iImage.Labels
  };
}

// Collect images used by any existing container so they are not deleted.
export async function fnGetUsedImageIds(clDockerGatewayClient: DockerGatewayClient): Promise<Set<string>> {
  const LaContainers = await clDockerGatewayClient.fnGetContainers(true);
  const LaUsedImageIds = new Set<string>();

  for (const LdContainer of LaContainers) {
    if (LdContainer.ImageID) {
      LaUsedImageIds.add(fnNormalizeImageId(LdContainer.ImageID));
    }
  }

  return LaUsedImageIds;
}

export { fnIsDanglingImage };

// Find all unused images, independent of stack membership.
export async function fnScanImages(
  clDockerGatewayClient: DockerGatewayClient,
  iConfig: AppConfig,
  iLdReport: CleanupReport,
  clLogger: Logger
): Promise<Candidate<DockerImage>[]> {
  clLogger.info("Scanning images");
  const [LaImages, LaUsedImageIds] = await Promise.all([
    clDockerGatewayClient.fnGetImages(),
    fnGetUsedImageIds(clDockerGatewayClient)
  ]);
  const LaCandidates: Candidate<DockerImage>[] = [];

  for (const LdImage of LaImages) {
    const LdSafety = fnIsImageSafeToDelete(LdImage, LaUsedImageIds, iConfig.imageCleanupMode);
    const LdRecord = fnToRecord(LdImage, LdSafety.reason);
    if (LdSafety.safe) {
      LaCandidates.push({ resource: LdImage, record: LdRecord });
      iLdReport.images.candidates.push(LdRecord);
      clLogger.info(`Image candidate: ${LdRecord.id} ${LdRecord.name} ${LdRecord.reason}`);
    } else {
      clLogger.info(`Ignoring image ${LdRecord.id}: ${LdRecord.reason}`);
    }
  }

  return LaCandidates;
}

// Delete only the images confirmed by the user.
export async function fnDeleteImageCandidates(
  clDockerGatewayClient: DockerGatewayClient,
  iLaCandidates: Candidate<DockerImage>[],
  iLdReport: CleanupReport,
  clLogger: Logger
): Promise<void> {
  for (const LdCandidate of iLaCandidates) {
    try {
      await clDockerGatewayClient.fnRemoveImage(LdCandidate.resource.Id);
      iLdReport.images.deleted.push(LdCandidate.record);
      clLogger.info(`Deleted image ${LdCandidate.resource.Id}`);
    } catch (iLdError) {
      const LdFailed = {
        ...LdCandidate.record,
        error: fnFormatAxiosError(iLdError)
      };
      iLdReport.images.failed.push(LdFailed);
      clLogger.error(`Failed deleting image ${LdCandidate.resource.Id}: ${LdFailed.error}`);
    }
  }
}
