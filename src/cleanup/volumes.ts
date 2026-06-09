import { Logger } from "winston";
import { DockerGatewayClient } from "../docker-gateway-client.js";
import { fnFormatAxiosError } from "../portainer-client.js";
import { AppConfig, Candidate, CleanupReport, DockerVolume, ResourceRecord } from "../types.js";
import { fnHasProtectedLabels, fnIsVolumeSafeToDelete, fnMatchesProtectedName } from "../safety/validator.js";

// Convert Docker volume metadata into the shared report row shape.
function fnToRecord(iVolume: DockerVolume, iLsStackName?: string, iLsReason?: string): ResourceRecord {
  return {
    id: iVolume.Name,
    name: iVolume.Name,
    reason: iLsReason,
    stackNamespace: iLsStackName,
    labels: iVolume.Labels
  };
}

// Detect stack identity from labels first, then fall back to stack-name volume prefixes.
function fnGetVolumeStackName(iVolume: DockerVolume, iLaActiveStackNames: Set<string>): string | undefined {
  const LdLabels = iVolume.Labels ?? {};
  const LsLabelStackName =
    LdLabels["com.docker.stack.namespace"] ??
    LdLabels["com.docker.compose.project"] ??
    LdLabels["io.portainer.stack.name"];

  if (LsLabelStackName) {
    return LsLabelStackName;
  }

  return [...iLaActiveStackNames]
    .sort((LsLeftStackName, LsRightStackName) => LsRightStackName.length - LsLeftStackName.length)
    .find((LsStackName) => iVolume.Name === LsStackName || iVolume.Name.startsWith(`${LsStackName}_`));
}

// Collect every volume currently mounted by any container.
export async function fnGetUsedVolumeNames(clDockerGatewayClient: DockerGatewayClient): Promise<Set<string>> {
  const LaContainers = await clDockerGatewayClient.fnGetContainers(true);
  const LaUsedVolumeNames = new Set<string>();

  for (const LdContainer of LaContainers) {
    for (const LdMount of LdContainer.Mounts ?? []) {
      if (LdMount.Type === "volume" && LdMount.Name) {
        LaUsedVolumeNames.add(LdMount.Name);
      }
    }
  }

  return LaUsedVolumeNames;
}

// Keep a named helper for protected-volume checks used by future stages.
export function fnIsProtectedVolume(iVolume: DockerVolume): boolean {
  return fnHasProtectedLabels(iVolume.Labels) || fnMatchesProtectedName(iVolume.Name);
}

// Find unused volumes from active stacks plus unused volumes without a stack name.
export async function fnScanVolumes(
  clDockerGatewayClient: DockerGatewayClient,
  iConfig: AppConfig,
  iLaActiveStackNames: Set<string>,
  iLdReport: CleanupReport,
  clLogger: Logger
): Promise<Candidate<DockerVolume>[]> {
  clLogger.info("Scanning volumes");
  const [LdVolumeList, LaUsedVolumeNames] = await Promise.all([
    clDockerGatewayClient.fnGetVolumes(),
    fnGetUsedVolumeNames(clDockerGatewayClient)
  ]);
  const LaCandidates: Candidate<DockerVolume>[] = [];

  for (const LdVolume of LdVolumeList.Volumes ?? []) {
    const LsStackName = fnGetVolumeStackName(LdVolume, iLaActiveStackNames);
    if (LsStackName && !iLaActiveStackNames.has(LsStackName)) {
      continue;
    }

    const LdSafety = fnIsVolumeSafeToDelete(LdVolume, LaUsedVolumeNames, iConfig.volumeCleanupMode);
    const LdRecord = fnToRecord(LdVolume, LsStackName, LdSafety.reason);
    if (LdSafety.safe) {
      LaCandidates.push({ resource: LdVolume, record: LdRecord });
      iLdReport.volumes.candidates.push(LdRecord);
      clLogger.info(`Volume candidate: ${LdVolume.Name} ${LdRecord.reason}`);
    } else {
      clLogger.info(`Ignoring volume ${LdVolume.Name}: ${LdRecord.reason}`);
    }
  }

  return LaCandidates;
}

// Delete only the volumes confirmed by the user.
export async function fnDeleteVolumeCandidates(
  clDockerGatewayClient: DockerGatewayClient,
  iLaCandidates: Candidate<DockerVolume>[],
  iLdReport: CleanupReport,
  clLogger: Logger
): Promise<void> {
  for (const LdCandidate of iLaCandidates) {
    try {
      await clDockerGatewayClient.fnRemoveVolume(LdCandidate.resource.Name);
      iLdReport.volumes.deleted.push(LdCandidate.record);
      clLogger.info(`Deleted volume ${LdCandidate.resource.Name}`);
    } catch (iLdError) {
      const LdFailed = {
        ...LdCandidate.record,
        error: fnFormatAxiosError(iLdError)
      };
      iLdReport.volumes.failed.push(LdFailed);
      clLogger.error(`Failed deleting volume ${LdCandidate.resource.Name}: ${LdFailed.error}`);
    }
  }
}
