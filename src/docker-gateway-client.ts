import axios, { AxiosInstance } from "axios";
import https from "node:https";
import { AppConfig, AuthHeaders, DockerContainer, DockerImage, DockerVersion, DockerVolumeList } from "./types.js";

export class DockerGatewayClient {
  private readonly clHttp: AxiosInstance;

  // Build a Docker API client routed through the selected Portainer endpoint.
  constructor(iConfig: AppConfig, iAuthHeaders: AuthHeaders) {
    if (!iConfig.endpointId) {
      throw new Error("Docker gateway client requires a resolved endpoint ID");
    }

    this.clHttp = axios.create({
      baseURL: `${iConfig.portainerUrl}/api/endpoints/${iConfig.endpointId}/docker`,
      timeout: 60000,
      headers: iAuthHeaders,
      httpsAgent: iConfig.tlsVerify ? undefined : new https.Agent({ rejectUnauthorized: false })
    });
  }

  // Fetch containers with all states so cleanup can inspect exited/dead resources.
  async fnGetContainers(iLbAll = true): Promise<DockerContainer[]> {
    const LdResponse = await this.clHttp.get<DockerContainer[]>("/containers/json", {
      params: { all: iLbAll }
    });
    return LdResponse.data;
  }

  // Validate Docker gateway access without mutating any Docker resource.
  async fnGetVersion(): Promise<DockerVersion> {
    const LdResponse = await this.clHttp.get<DockerVersion>("/version");
    return LdResponse.data;
  }

  // Inspect a single container when future stages need detailed metadata.
  async fnInspectContainer(iLsContainerId: string): Promise<DockerContainer> {
    const LdResponse = await this.clHttp.get<DockerContainer>(`/containers/${encodeURIComponent(iLsContainerId)}/json`);
    return LdResponse.data;
  }

  // Delete only the selected container without forcing or deleting volumes.
  async fnRemoveContainer(iLsContainerId: string): Promise<void> {
    await this.clHttp.delete(`/containers/${encodeURIComponent(iLsContainerId)}`, {
      params: { v: false, force: false }
    });
  }

  // Fetch Docker volumes before filtering unused candidates.
  async fnGetVolumes(): Promise<DockerVolumeList> {
    const LdResponse = await this.clHttp.get<DockerVolumeList>("/volumes");
    return LdResponse.data;
  }

  // Delete a selected volume after the CLI confirmation flow.
  async fnRemoveVolume(iLsVolumeName: string): Promise<void> {
    await this.clHttp.delete(`/volumes/${encodeURIComponent(iLsVolumeName)}`);
  }

  // Fetch all images so the image stage can find unused images.
  async fnGetImages(): Promise<DockerImage[]> {
    const LdResponse = await this.clHttp.get<DockerImage[]>("/images/json", {
      params: { all: true }
    });
    return LdResponse.data;
  }

  // Delete a selected image without force-pruning related resources.
  async fnRemoveImage(iLsImageId: string): Promise<void> {
    await this.clHttp.delete(`/images/${encodeURIComponent(iLsImageId)}`, {
      params: { force: false, noprune: false }
    });
  }
}
