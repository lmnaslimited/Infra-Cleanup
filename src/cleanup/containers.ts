import { Logger } from "winston";
import { DockerGatewayClient } from "../docker-gateway-client.js";
import { fnFormatAxiosError } from "../portainer-client.js";
import { Candidate, CleanupReport, DockerContainer, ResourceRecord } from "../types.js";

const GaCleanableStates = new Set(["exited", "dead"]);

// Extract the display name Docker returns with a leading slash.
function fnContainerName(iContainer: DockerContainer): string {
  return iContainer.Names?.[0]?.replace(/^\//, "") ?? "";
}

// Shorten Docker IDs for readable tables and reports.
function fnShortId(iLsId?: string): string {
  return iLsId?.replace(/^sha256:/, "").slice(0, 12) ?? "";
}

// Convert Docker container metadata into the shared report row shape.
function fnToRecord(iContainer: DockerContainer, iLsReason?: string): ResourceRecord {
  const LdLabels = iContainer.Labels ?? {};
  const LsStackName = fnGetContainerStackName(iContainer);
  return {
    id: fnShortId(iContainer.Id),
    name: fnContainerName(iContainer),
    image: iContainer.Image,
    state: iContainer.State,
    status: iContainer.Status,
    reason: iLsReason,
    labels: LdLabels,
    serviceName: LdLabels["com.docker.swarm.service.name"],
    stackNamespace: LsStackName,
    taskName: LdLabels["com.docker.swarm.task.name"],
    desiredState: LdLabels["com.docker.swarm.task.desired-state"]
  };
}

// Read stack/project identity from the labels Docker and Portainer commonly add.
export function fnGetContainerStackName(iContainer: DockerContainer): string | undefined {
  const LdLabels = iContainer.Labels ?? {};
  return (
    LdLabels["com.docker.stack.namespace"] ??
    LdLabels["com.docker.compose.project"] ??
    LdLabels["io.portainer.stack.name"]
  );
}

// Find exited/dead containers that belong to active stacks.
export async function fnScanContainers(
  clDockerGatewayClient: DockerGatewayClient,
  iLaActiveStackNames: Set<string>,
  iLdReport: CleanupReport,
  clLogger: Logger
): Promise<Candidate<DockerContainer>[]> {
  clLogger.info("Scanning containers");
  const LaContainers = await clDockerGatewayClient.fnGetContainers(true);
  const LaCandidates: Candidate<DockerContainer>[] = [];

  for (const LdContainer of LaContainers) {
    const LsState = (LdContainer.State ?? "").toLowerCase();
    const LsStackName = fnGetContainerStackName(LdContainer);

    if (!GaCleanableStates.has(LsState)) {
      continue;
    }

    if (!LsStackName) {
      clLogger.info(`Ignoring container ${LdContainer.Id}: container does not belong to a Portainer stack`);
      continue;
    }

    if (!iLaActiveStackNames.has(LsStackName)) {
      clLogger.info(`Ignoring container ${LdContainer.Id}: stack is not active: ${LsStackName}`);
      continue;
    }

    const LdRecord = fnToRecord(LdContainer, `exited/dead container from active stack: ${LsStackName}`);
    LaCandidates.push({ resource: LdContainer, record: LdRecord });
    iLdReport.containers.candidates.push(LdRecord);
    clLogger.info(`Container candidate: ${LdRecord.id} ${LdRecord.name} ${LdRecord.image} ${LdRecord.state} ${LdRecord.reason}`);
  }

  return LaCandidates;
}

// Delete only the containers confirmed by the user.
export async function fnDeleteContainerCandidates(
  clDockerGatewayClient: DockerGatewayClient,
  iLaCandidates: Candidate<DockerContainer>[],
  iLdReport: CleanupReport,
  clLogger: Logger
): Promise<void> {
  for (const LdCandidate of iLaCandidates) {
    try {
      await clDockerGatewayClient.fnRemoveContainer(LdCandidate.resource.Id);
      iLdReport.containers.deleted.push(LdCandidate.record);
      clLogger.info(`Deleted container ${LdCandidate.resource.Id}`);
    } catch (iLdError) {
      const LdFailed = {
        ...LdCandidate.record,
        error: fnFormatAxiosError(iLdError)
      };
      iLdReport.containers.failed.push(LdFailed);
      clLogger.error(`Failed deleting container ${LdCandidate.resource.Id}: ${LdFailed.error}`);
    }
  }
}
