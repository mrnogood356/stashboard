import { THEPORNDB_API_URL } from '../theporndb/theporndb-address';
import { BadGatewayException } from '@nestjs/common';
import { stashImageVersion } from './stash-image-version.util';
import {
  type StashAdapterBaseConfig,
  type StashGroupInput,
  type StashGroupSceneDetails,
  type StashOrganizerScene,
  type StashSceneMatchInput,
} from './stash.types';
import {
  STASH_ORGANIZER_SCENE_FIELDS,
  STASH_GENDERS,
  hostLabel,
} from './stash-tools.shared';
import { StashChecksApi } from './stash-checks.api';

/** What Match scenes and Rename files need: scenes with their files, StashDB lookups, moving files and saving matches. */
export abstract class StashOrganizerApi extends StashChecksApi {
  /** Scenes with their files and fingerprints, for matching and renaming. */
  async findOrganizerScenes(
    config: StashAdapterBaseConfig,
    options: {
      page: number;
      perPage: number;
      sceneFilter: Record<string, unknown>;
      sort?: string;
      direction?: 'ASC' | 'DESC';
      /** Stash's own search: title, file name, folder and more. */
      q?: string;
    },
  ): Promise<{ total: number; items: StashOrganizerScene[] }> {
    const payload = (await this.executeQuery(
      config,
      `query OrganizerScenes($filter: FindFilterType, $scene_filter: SceneFilterType) {
        findScenes(filter: $filter, scene_filter: $scene_filter) {
          count
          scenes { ${STASH_ORGANIZER_SCENE_FIELDS} }
        }
      }`,
      {
        filter: {
          page: Math.max(1, Math.floor(options.page)),
          per_page: Math.min(100, Math.max(1, Math.floor(options.perPage))),
          sort: options.sort ?? 'created_at',
          direction: options.direction ?? 'DESC',
          ...(options.q?.trim() ? { q: options.q.trim() } : {}),
        },
        scene_filter: options.sceneFilter,
      },
    )) as unknown as {
      data?: { findScenes?: { count?: unknown; scenes?: unknown[] } };
    };
    const result = payload.data?.findScenes;
    return {
      total: typeof result?.count === 'number' ? result.count : 0,
      items: (result?.scenes ?? []).flatMap((scene) => {
        const parsed = this.toOrganizerScene(scene);
        return parsed ? [parsed] : [];
      }),
    };
  }

  async getOrganizerScene(
    config: StashAdapterBaseConfig,
    sceneId: string,
  ): Promise<StashOrganizerScene | null> {
    const id = this.normalizeEntityId(sceneId);
    if (!id) {
      return null;
    }
    const payload = (await this.executeQuery(
      config,
      `query OrganizerScene($id: ID!) { findScene(id: $id) { ${STASH_ORGANIZER_SCENE_FIELDS} } }`,
      { id },
    )) as unknown as { data?: { findScene?: unknown } };
    return this.toOrganizerScene(payload.data?.findScene);
  }

  /** Stash-box endpoints (StashDB and friends) set up in Stash. */
  listStashBoxEndpoints(config: StashAdapterBaseConfig): Promise<string[]> {
    return this.getStashBoxEndpoints(config);
  }

  /** Every stash-box set up in Stash (StashDB, FansDB, ThePornDB…), with its key. */
  async listStashBoxes(
    config: StashAdapterBaseConfig,
  ): Promise<Array<{ name: string; endpoint: string; apiKey: string | null }>> {
    const payload = (await this.executeQuery(
      config,
      `query Boxes { configuration { general { stashBoxes { name endpoint api_key } } } }`,
    )) as unknown as {
      data?: {
        configuration?: {
          general?: { stashBoxes?: Array<Record<string, unknown>> };
        };
      };
    };
    return (payload.data?.configuration?.general?.stashBoxes ?? []).flatMap(
      (box) => {
        const endpoint = this.normalizeOptionalString(box.endpoint);
        if (!endpoint) {
          return [];
        }
        return [
          {
            name: this.normalizeOptionalString(box.name) ?? hostLabel(endpoint),
            endpoint,
            apiKey: this.normalizeOptionalString(box.api_key),
          },
        ];
      },
    );
  }

  /**
   * The parts of Stash's Identify settings a match should follow: which
   * performers to add (by gender), per field (performers, studio, tags) whether to
   * create ones that don't exist yet, and whether a matched scene is marked
   * organized (by default, or for one source's endpoint). Null where Stash
   * says nothing, and all null when it can't be asked.
   */
  async getIdentifyDefaults(config: StashAdapterBaseConfig): Promise<{
    includeMalePerformers: boolean | null;
    /** Only performers of these genders, when Stash lists any. */
    performerGenders: string[] | null;
    createMissing: Record<'performers' | 'studio' | 'tags', boolean | null>;
    setOrganized: boolean | null;
    /** A source's own "Set organized", by its stash-box endpoint. */
    setOrganizedFor: Record<string, boolean>;
  }> {
    const settings = await this.getIdentifySettings(config).catch(() => null);
    const options = settings?.options ?? null;
    const fieldOptions = Array.isArray(options?.['fieldOptions'])
      ? (options['fieldOptions'] as Array<Record<string, unknown>>)
      : [];
    const createFor = (field: string) => {
      const entry = fieldOptions.find(
        (option) => String(option['field']).toLowerCase() === field,
      );
      return typeof entry?.['createMissing'] === 'boolean'
        ? entry['createMissing']
        : null;
    };
    const flag = (value: unknown) =>
      typeof value === 'boolean' ? value : null;
    const setOrganizedFor: Record<string, boolean> = {};
    for (const source of settings?.sources ?? []) {
      const own = flag(source.options['setOrganized']);
      if (source.endpoint && own !== null) {
        setOrganizedFor[source.endpoint] = own;
      }
    }
    const genders = Array.isArray(options?.['performerGenders'])
      ? (options['performerGenders'] as unknown[])
          .filter((gender): gender is string => typeof gender === 'string')
          .map((gender) => gender.toUpperCase())
      : [];
    return {
      includeMalePerformers: flag(options?.['includeMalePerformers']),
      performerGenders: genders.length > 0 ? genders : null,
      createMissing: {
        performers: createFor('performers'),
        studio: createFor('studio'),
        tags: createFor('tags'),
      },
      setOrganized: flag(options?.['setOrganized']),
      setOrganizedFor,
    };
  }

  /** Stash's installed scene scrapers that can look a scene up from its file (by fragment). */
  async listFragmentSceneScrapers(
    config: StashAdapterBaseConfig,
  ): Promise<Array<{ id: string; name: string }>> {
    const payload = (await this.executeQuery(
      config,
      `query Scrapers { listScrapers(types: [SCENE]) { id name scene { supported_scrapes } } }`,
    )) as unknown as {
      data?: {
        listScrapers?: Array<{
          id?: unknown;
          name?: unknown;
          scene?: { supported_scrapes?: unknown } | null;
        }>;
      };
    };
    return (payload.data?.listScrapers ?? []).flatMap((scraper) => {
      const id = this.normalizeOptionalString(scraper.id);
      const supported = Array.isArray(scraper.scene?.supported_scrapes)
        ? scraper.scene.supported_scrapes
        : [];
      if (!id || !supported.includes('FRAGMENT')) {
        return [];
      }
      return [{ id, name: this.normalizeOptionalString(scraper.name) ?? id }];
    });
  }

  /**
   * Stash's own Identify with the given scrapers as sources. Stash only saves
   * what a scraper returns for that exact file, one result per scene.
   */
  async identifyWithScrapers(
    config: StashAdapterBaseConfig,
    scraperIds: string[],
    sceneIds: string[],
  ): Promise<string | null> {
    const ids = sceneIds
      .map((id) => this.normalizeEntityId(id))
      .filter((id): id is string => !!id);
    if (scraperIds.length === 0 || ids.length === 0) {
      return null;
    }
    const saved = await this.getIdentifySettings(config);
    const payload = (await this.executeQuery(
      config,
      `mutation Identify($input: IdentifyMetadataInput!) { metadataIdentify(input: $input) }`,
      {
        input: {
          sources: scraperIds.map((scraperId) => {
            const own = saved?.sources.find(
              (entry) => entry.scraperId === scraperId,
            )?.options;
            return {
              source: { scraper_id: scraperId },
              ...(own ? { options: own } : {}),
            };
          }),
          // Your saved Identify options ("Set organized" and the rest).
          ...(saved?.options ? { options: saved.options } : {}),
          sceneIDs: ids,
        },
      },
      false,
    )) as unknown as { data?: Record<string, unknown> };
    const value = Object.values(payload.data ?? {})[0];
    return typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : null;
  }

  /** Moves or renames a file; Stash keeps the scene, its history and generated files. */
  async moveFile(
    config: StashAdapterBaseConfig,
    fileId: string,
    destinationFolder: string,
    destinationBasename: string,
  ): Promise<void> {
    const id = this.normalizeEntityId(fileId);
    if (!id) {
      throw new BadGatewayException('That file has no id in Stash.');
    }
    const payload = (await this.executeQuery(
      config,
      `mutation Move($input: MoveFilesInput!) { moveFiles(input: $input) }`,
      {
        input: {
          ids: [id],
          destination_folder: destinationFolder,
          destination_basename: destinationBasename,
        },
      },
      false,
    )) as unknown as { data?: { moveFiles?: unknown } };
    if (payload.data?.moveFiles === false) {
      throw new BadGatewayException('Stash could not move the file.');
    }
  }

  /** A local studio for a StashDB studio: by StashDB id, then by name, else a new one. */
  async ensureStudio(
    config: StashAdapterBaseConfig,
    studio: {
      name: string;
      stashId: string;
      endpoint: string;
      imageUrl?: string | null;
      /** False to only link one that already exists, as Stash's Identify can be set to. */
      create?: boolean;
    },
  ): Promise<string | null> {
    const link = { endpoint: studio.endpoint, stashId: studio.stashId };
    const found =
      (await this.findEntityByStashId(
        config,
        'studio',
        studio.endpoint,
        studio.stashId,
      )) ??
      (await this.findEntityByName(config, 'studio', studio.name, null, link));
    if (found) {
      await this.fillMissingImage(config, 'studio', found, studio.imageUrl);
      return found;
    }
    // StashDB's "Mr Anal" may be the local "Mr. Anal", with this as an alias.
    const aliased = await this.findEntityByAlias(
      config,
      'studio',
      studio.name,
      link,
    );
    if (aliased) {
      await this.fillMissingImage(config, 'studio', aliased, studio.imageUrl);
      return aliased;
    }
    if (studio.create === false) {
      return null;
    }
    let payload: { data?: { studioCreate?: { id?: unknown } } };
    try {
      payload = await this.withImageOrWithout(
        studio.imageUrl,
        (image) =>
          this.executeQuery(
            config,
            `mutation NewStudio($input: StudioCreateInput!) { studioCreate(input: $input) { id } }`,
            {
              input: {
                name: studio.name,
                stash_ids: [
                  { endpoint: studio.endpoint, stash_id: studio.stashId },
                ],
                ...(image ? { image } : {}),
              },
            },
            false,
          ) as unknown as Promise<{
            data?: { studioCreate?: { id?: unknown } };
          }>,
      );
    } catch (error) {
      // Stash names the studio that has it as an alias; use that one.
      const owner = this.aliasOwner(error);
      const existing = owner
        ? await this.findEntityByName(config, 'studio', owner, null, link)
        : null;
      if (existing) {
        return existing;
      }
      throw error;
    }
    const id = this.normalizeOptionalString(payload.data?.studioCreate?.id);
    if (!id) {
      throw new BadGatewayException(
        `Stash did not create the studio ${studio.name}.`,
      );
    }
    return id;
  }

  /** A local performer for a StashDB performer: by StashDB id, then by name, else a new one. */
  async ensurePerformer(
    config: StashAdapterBaseConfig,
    performer: {
      name: string;
      disambiguation: string | null;
      gender: string | null;
      stashId: string;
      endpoint: string;
      imageUrl?: string | null;
      /** False to only link one that already exists, as Stash's Identify can be set to. */
      create?: boolean;
    },
  ): Promise<string | null> {
    const found =
      (await this.findEntityByStashId(
        config,
        'performer',
        performer.endpoint,
        performer.stashId,
      )) ??
      (await this.findEntityByName(
        config,
        'performer',
        performer.name,
        performer.disambiguation,
        { endpoint: performer.endpoint, stashId: performer.stashId },
      ));
    if (found) {
      await this.fillMissingImage(
        config,
        'performer',
        found,
        performer.imageUrl,
      );
      return found;
    }
    if (performer.create === false) {
      return null;
    }
    const gender =
      performer.gender && STASH_GENDERS.has(performer.gender)
        ? performer.gender
        : undefined;
    const payload = await this.withImageOrWithout(
      performer.imageUrl,
      (image) =>
        this.executeQuery(
          config,
          `mutation NewPerformer($input: PerformerCreateInput!) { performerCreate(input: $input) { id } }`,
          {
            input: {
              name: performer.name,
              ...(performer.disambiguation
                ? { disambiguation: performer.disambiguation }
                : {}),
              ...(gender ? { gender } : {}),
              ...(image ? { image } : {}),
              stash_ids: [
                { endpoint: performer.endpoint, stash_id: performer.stashId },
              ],
            },
          },
          false,
        ) as unknown as Promise<{
          data?: { performerCreate?: { id?: unknown } };
        }>,
    );
    const id = this.normalizeOptionalString(payload.data?.performerCreate?.id);
    if (!id) {
      throw new BadGatewayException(
        `Stash did not create the performer ${performer.name}.`,
      );
    }
    return id;
  }

  /** A local tag with this name or alias, created when missing. Null if Stash refuses it. */
  async ensureTag(
    config: StashAdapterBaseConfig,
    name: string,
    create = true,
  ): Promise<string | null> {
    const found = await this.findEntityByName(config, 'tag', name);
    if (found) {
      return found;
    }
    try {
      const aliasId = await this.findEntityByAlias(config, 'tag', name);
      if (aliasId || !create) {
        return aliasId;
      }
      const payload = (await this.executeQuery(
        config,
        `mutation NewTag($input: TagCreateInput!) { tagCreate(input: $input) { id } }`,
        { input: { name } },
        false,
      )) as unknown as { data?: { tagCreate?: { id?: unknown } } };
      return this.normalizeOptionalString(payload.data?.tagCreate?.id);
    } catch {
      return null;
    }
  }

  /**
   * A performer or studio by this name, for the scene edit sheet: the one
   * Stash already has by that name (any case) or alias, else a new one with
   * just the name.
   */
  async createNamed(
    config: StashAdapterBaseConfig,
    kind: 'performer' | 'studio',
    name: string,
  ): Promise<{ id: string; name: string; created: boolean }> {
    const existing =
      (await this.findEntityByName(config, kind, name)) ??
      (kind === 'studio'
        ? await this.findEntityByAlias(config, kind, name)
        : null);
    if (existing) {
      return { id: existing, name, created: false };
    }
    const mutation =
      kind === 'studio'
        ? `mutation NewStudio($input: StudioCreateInput!) { studioCreate(input: $input) { id name } }`
        : `mutation NewPerformer($input: PerformerCreateInput!) { performerCreate(input: $input) { id name } }`;
    let payload: Record<string, { id?: unknown; name?: unknown } | undefined>;
    try {
      payload =
        (
          (await this.executeQuery(
            config,
            mutation,
            { input: { name } },
            false,
          )) as unknown as {
            data?: Record<string, { id?: unknown; name?: unknown } | undefined>;
          }
        ).data ?? {};
    } catch (error) {
      // Stash names the one that has it as an alias; use that one.
      const owner = this.aliasOwner(error);
      const id = owner
        ? await this.findEntityByName(config, kind, owner)
        : null;
      if (id && owner) {
        return { id, name: owner, created: false };
      }
      throw error;
    }
    const made =
      payload[kind === 'studio' ? 'studioCreate' : 'performerCreate'];
    const id = this.normalizeOptionalString(made?.id);
    if (!id) {
      throw new BadGatewayException(
        `Stash did not create the ${kind} ${name}.`,
      );
    }
    return {
      id,
      name: this.normalizeOptionalString(made?.name) ?? name,
      created: true,
    };
  }

  /**
   * Sends scenes' fingerprints to one of the stash-boxes set up in Stash
   * (what Stash's Tagger does with "Submit fingerprints"): Stash uses its
   * own key for that box. Throws with a plain reason when it can't.
   */
  async submitFingerprints(
    config: StashAdapterBaseConfig,
    sceneIds: string[],
    endpoint: string,
  ): Promise<void> {
    const ids = sceneIds
      .map((id) => this.normalizeEntityId(id))
      .filter((id): id is string => !!id);
    if (ids.length === 0) {
      return;
    }
    const boxes = await this.listStashBoxes(config);
    let index = boxes.findIndex((box) => sameEndpoint(box.endpoint, endpoint));
    if (index < 0) {
      // Stashboard once saved ThePornDB links under its API's address
      // (api.theporndb.net) rather than Stash's (theporndb.net/graphql).
      // Stash only sends for links under its own, so those are moved over.
      index = boxes.findIndex(
        (box) => catalogService(box.endpoint) === catalogService(endpoint),
      );
      if (index >= 0 && catalogService(endpoint) === 'theporndb.net') {
        await this.moveStashBoxLinks(
          config,
          ids,
          endpoint.trim(),
          boxes[index].endpoint,
        );
        endpoint = boxes[index].endpoint;
      } else {
        index = -1;
      }
    }
    if (index < 0) {
      throw new BadGatewayException(
        `Stash doesn't have ${hostLabel(endpoint)} set up. Add it in Stash under Settings → Metadata Providers, with its API key.`,
      );
    }
    // Stash looks for scenes linked with its own spelling of the address,
    // exactly, and quietly sends nothing for any other.
    if (boxes[index].endpoint !== endpoint.trim()) {
      throw new BadGatewayException(
        `This scene's link to ${boxes[index].name} is saved as ${endpoint.trim()}, but Stash has it as ${boxes[index].endpoint}, so Stash wouldn't send anything. Make the two addresses the same (here under Settings → Integrations, or in Stash under Metadata Providers), then match the scene again.`,
      );
    }
    const send = async (input: Record<string, unknown>) => {
      const payload = (await this.executeQuery(
        config,
        `mutation SubmitFingerprints($input: StashBoxFingerprintSubmissionInput!) { submitStashBoxFingerprints(input: $input) }`,
        { input },
        false,
      )) as unknown as { data?: { submitStashBoxFingerprints?: unknown } };
      if (payload.data?.submitStashBoxFingerprints !== true) {
        throw new BadGatewayException(
          `${boxes[index].name} didn't take the fingerprints.`,
        );
      }
    };
    try {
      await send({ scene_ids: ids, stash_box_endpoint: boxes[index].endpoint });
    } catch (error) {
      // Stash before 0.24 names the box by its place in the list.
      if (
        !/stash_box_endpoint|unknown field|not defined/i.test(
          this.errorMessage(error),
        )
      ) {
        throw error;
      }
      await send({ scene_ids: ids, stash_box_index: index });
    }
  }

  /** Saves a StashDB match onto a local scene. */
  /**
   * Moves these scenes' links from one spelling of a stash-box's address to
   * Stash's own, keeping each id (see relinked). Throws, sending nothing,
   * for a scene with another id already under Stash's spelling.
   */
  private async moveStashBoxLinks(
    config: StashAdapterBaseConfig,
    sceneIds: string[],
    from: string,
    to: string,
  ): Promise<void> {
    const conflicts: string[] = [];
    for (const id of sceneIds) {
      const payload = (await this.executeQuery(
        config,
        `query SceneLinks($id: ID!) { findScene(id: $id) { stash_ids { endpoint stash_id } } }`,
        { id },
        false,
      )) as unknown as {
        data?: { findScene?: { stash_ids?: unknown } | null };
      };
      const before = payload.data?.findScene?.stash_ids;
      const links = relinked(before, from, to);
      if (links) {
        await this.executeQuery(
          config,
          `mutation MoveLinks($input: SceneUpdateInput!) { sceneUpdate(input: $input) { id } }`,
          { input: { id, stash_ids: links } },
          false,
        );
      } else if (
        Array.isArray(before) &&
        before.some(
          (entry: unknown) =>
            (entry as { endpoint?: unknown } | null)?.endpoint === from,
        )
      ) {
        conflicts.push(id);
      }
    }
    if (conflicts.length > 0) {
      // Sending under Stash's address would send for the other id.
      throw new BadGatewayException(
        `Stash scene ${conflicts.join(', ')} has one ThePornDB id under ${from} and another under ${to}. Remove the wrong one in Stash, then send the fingerprints again.`,
      );
    }
  }

  /**
   * Moves every scene's, performer's and studio's links from one spelling of
   * a stash-box's address to Stash's own, keeping each id. One that already
   * has another id under Stash's spelling is left as it is. Returns how many
   * were moved; throws when Stash doesn't keep a move.
   */
  async moveStashBoxLinksEverywhere(
    config: StashAdapterBaseConfig,
    from: string,
    to: string,
  ): Promise<number> {
    const kinds = [
      [
        'findScenes',
        'scene_filter',
        'SceneFilterType',
        'scenes',
        'findScene',
        'sceneUpdate',
        'SceneUpdateInput',
      ],
      [
        'findPerformers',
        'performer_filter',
        'PerformerFilterType',
        'performers',
        'findPerformer',
        'performerUpdate',
        'PerformerUpdateInput',
      ],
      [
        'findStudios',
        'studio_filter',
        'StudioFilterType',
        'studios',
        'findStudio',
        'studioUpdate',
        'StudioUpdateInput',
      ],
    ] as const;
    let moved = 0;
    for (const [
      find,
      filterArg,
      filterType,
      list,
      findOne,
      update,
      inputType,
    ] of kinds) {
      // Moved ones drop out of the search. Ones left as they are stay, and
      // come first (by id), so each page starts past them. Every page moves
      // or leaves at least one it hadn't seen, so this ends.
      // A row that changes meanwhile can shift the pages, so it goes round
      // again until a whole pass moves nothing, and Stash's own count agrees
      // that only the rows left are still under the old address.
      let recounts = 0;
      for (let movedThisPass = -1; movedThisPass !== 0;) {
        movedThisPass = 0;
        const left = new Set<string>();
        const done = new Set<string>();
        for (;;) {
          const payload = (await this.executeQuery(
            config,
            `query LinkedUnder($filter: FindFilterType, $linked: ${filterType}) { ${find}(filter: $filter, ${filterArg}: $linked) { ${list} { id } } }`,
            {
              filter: {
                page: Math.floor(left.size / 100) + 1,
                per_page: 100,
                sort: 'id',
                direction: 'ASC',
              },
              linked: {
                stash_id_endpoint: { endpoint: from, modifier: 'NOT_NULL' },
              },
            },
            false,
          )) as unknown as {
            data?: Record<
              string,
              Record<string, Array<{ id?: unknown }>> | undefined
            >;
          };
          const ids = (payload.data?.[find]?.[list] ?? []).flatMap((row) => {
            const id = this.idOf(row.id);
            return id && !left.has(id) ? [id] : [];
          });
          if (ids.length === 0) {
            break;
          }
          for (const id of ids) {
            if (done.has(id)) {
              // Moved, yet still under the old address: Stash didn't keep it.
              throw new Error(
                `Stash kept ${list.slice(0, -1)} ${id} under ${from} after moving it`,
              );
            }
            // Its links as they are now, just before writing: Stash replaces
            // the whole list, so an older copy would undo a match saved since.
            const current = (await this.executeQuery(
              config,
              `query LinksOf($id: ID!) { ${findOne}(id: $id) { stash_ids { endpoint stash_id } } }`,
              { id },
              false,
            )) as unknown as {
              data?: Record<string, { stash_ids?: unknown } | null | undefined>;
            };
            const before = current.data?.[findOne]?.stash_ids;
            const links = relinked(before, from, to);
            if (!links) {
              // Still under the old address beside another id: it stays in
              // the search, so it's counted. Already moved: it's gone from it.
              if (
                Array.isArray(before) &&
                before.some(
                  (entry: unknown) =>
                    (entry as { endpoint?: unknown } | null)?.endpoint === from,
                )
              ) {
                left.add(id);
              }
              continue;
            }
            await this.executeQuery(
              config,
              `mutation MoveLinks($input: ${inputType}!) { ${update}(input: $input) { id } }`,
              { input: { id, stash_ids: links } },
              false,
            );
            done.add(id);
            moved += 1;
            movedThisPass += 1;
          }
        }
        if (movedThisPass === 0) {
          const counted = (await this.executeQuery(
            config,
            `query CountUnder($filter: FindFilterType, $linked: ${filterType}) { ${find}(filter: $filter, ${filterArg}: $linked) { count } }`,
            {
              filter: { per_page: 1 },
              linked: {
                stash_id_endpoint: { endpoint: from, modifier: 'NOT_NULL' },
              },
            },
            false,
          )) as unknown as {
            data?: Record<string, { count?: unknown } | undefined>;
          };
          const total = Number(counted.data?.[find]?.count ?? 0);
          let stillLeft = 0;
          for (const id of left) {
            const current = (await this.executeQuery(
              config,
              `query LinksOf($id: ID!) { ${findOne}(id: $id) { stash_ids { endpoint stash_id } } }`,
              { id },
              false,
            )) as unknown as {
              data?: Record<string, { stash_ids?: unknown } | null | undefined>;
            };
            const links = current.data?.[findOne]?.stash_ids;
            // Left on purpose only while still beside another id: one that
            // could move now sends it round again.
            if (
              Array.isArray(links) &&
              !relinked(links, from, to) &&
              links.some(
                (entry: unknown) =>
                  (entry as { endpoint?: unknown } | null)?.endpoint === from,
              )
            ) {
              stillLeft += 1;
            }
          }
          if (total > stillLeft) {
            // One was missed while the pages shifted: go round again.
            recounts += 1;
            if (recounts > 10) {
              throw new Error(
                `${total - stillLeft} ${list} still under ${from} after going round again`,
              );
            }
            movedThisPass = -1;
          }
        }
      }
    }
    return moved;
  }

  async applySceneMatch(
    config: StashAdapterBaseConfig,
    sceneId: string,
    match: StashSceneMatchInput,
  ): Promise<void> {
    const id = this.normalizeEntityId(sceneId);
    if (!id) {
      return;
    }
    const input: Record<string, unknown> = {
      id,
      stash_ids: match.stashIds.map((entry) => ({
        endpoint: entry.endpoint,
        stash_id: entry.stashId,
      })),
      performer_ids: match.performerIds,
      tag_ids: match.tagIds,
    };
    if (match.title) input['title'] = match.title;
    if (match.code) input['code'] = match.code;
    if (match.details) input['details'] = match.details;
    if (match.director) input['director'] = match.director;
    if (match.date) input['date'] = match.date;
    if (match.studioId) input['studio_id'] = match.studioId;
    if (match.coverImageUrl) input['cover_image'] = match.coverImageUrl;
    // As Stash's Identify does when "Set organized" is on; never unmarks.
    if (match.organized) input['organized'] = true;
    const run = (body: Record<string, unknown>) =>
      this.executeQuery(
        config,
        `mutation MatchScene($input: SceneUpdateInput!) { sceneUpdate(input: $input) { id } }`,
        { input: body },
        false,
      );
    try {
      await run(match.urls.length ? { ...input, urls: match.urls } : input);
    } catch (error) {
      const message = this.errorMessage(error);
      if (/cover|image/i.test(message) && input['cover_image']) {
        // The cover couldn't be downloaded; keep everything else.
        const { cover_image: _cover, ...rest } = input;
        await run(match.urls.length ? { ...rest, urls: match.urls } : rest);
        return;
      }
      if (!/urls/i.test(message) || match.urls.length === 0) {
        throw error;
      }
      // Older Stash has a single url field.
      await run({ ...input, url: match.urls[0] });
    }
  }

  protected async findEntityByStashId(
    config: StashAdapterBaseConfig,
    kind: 'studio' | 'performer',
    endpoint: string,
    stashId: string,
  ): Promise<string | null> {
    const found = await this.findEntityLinkedAt(
      config,
      kind,
      endpoint,
      stashId,
    );
    if (found || catalogService(endpoint) !== 'theporndb.net') {
      return found;
    }
    // Also under ThePornDB's API address, where Stashboard once linked them
    // (see moveStashBoxLinksEverywhere), until they've been moved.
    const legacy = `${THEPORNDB_API_URL}/graphql`;
    return endpoint.trim() === legacy
      ? null
      : this.findEntityLinkedAt(config, kind, legacy, stashId);
  }

  private async findEntityLinkedAt(
    config: StashAdapterBaseConfig,
    kind: 'studio' | 'performer',
    endpoint: string,
    stashId: string,
  ): Promise<string | null> {
    const plural = kind === 'studio' ? 'Studios' : 'Performers';
    const list = kind === 'studio' ? 'studios' : 'performers';
    const filterType =
      kind === 'studio' ? 'StudioFilterType' : 'PerformerFilterType';
    try {
      const payload = (await this.executeQuery(
        config,
        `query ByStashId($filter: ${filterType}) { find${plural}(${kind}_filter: $filter, filter: { per_page: 1 }) { ${list} { id } } }`,
        {
          filter: {
            stash_id_endpoint: {
              endpoint,
              stash_id: stashId,
              modifier: 'EQUALS',
            },
          },
        },
      )) as unknown as {
        data?: Record<
          string,
          { [key: string]: Array<{ id?: unknown }> } | undefined
        >;
      };
      return this.normalizeOptionalString(
        payload.data?.[`find${plural}`]?.[list]?.[0]?.id,
      );
    } catch {
      // Older Stash can't filter by StashDB id; fall back to the name.
      return null;
    }
  }

  /**
   * Gives a studio or performer that still has Stash's placeholder the
   * StashDB image. Best effort: a missing logo never fails a match.
   */
  protected async fillMissingImage(
    config: StashAdapterBaseConfig,
    kind: 'studio' | 'performer',
    id: string,
    imageUrl: string | null | undefined,
  ): Promise<void> {
    if (!imageUrl) {
      return;
    }
    const find = kind === 'studio' ? 'findStudio' : 'findPerformer';
    try {
      const payload = (await this.executeQuery(
        config,
        `query CurrentImage($id: ID!) { ${find}(id: $id) { image_path } }`,
        { id },
      )) as unknown as {
        data?: Record<string, { image_path?: unknown } | null | undefined>;
      };
      const path = payload.data?.[find]?.image_path;
      if (typeof path === 'string' && !path.includes('default=true')) {
        return;
      }
      const update = kind === 'studio' ? 'studioUpdate' : 'performerUpdate';
      const input =
        kind === 'studio' ? 'StudioUpdateInput' : 'PerformerUpdateInput';
      await this.executeQuery(
        config,
        `mutation SetImage($input: ${input}!) { ${update}(input: $input) { id } }`,
        { input: { id, image: imageUrl } },
        false,
      );
    } catch {
      // Stash couldn't fetch the image; leave it as it is.
    }
  }

  /**
   * Creates with the StashDB image, and without it when Stash refuses (it
   * couldn't download the image, say): a missing logo beats a failed match.
   */
  protected async withImageOrWithout<T>(
    imageUrl: string | null | undefined,
    create: (image: string | null) => Promise<T>,
  ): Promise<T> {
    if (!imageUrl) {
      return create(null);
    }
    try {
      return await create(imageUrl);
    } catch (error) {
      if (this.aliasOwner(error)) {
        throw error;
      }
      return create(null);
    }
  }

  /** A studio or tag that lists this name among its aliases. */
  protected async findEntityByAlias(
    config: StashAdapterBaseConfig,
    kind: 'studio' | 'tag',
    name: string,
    link?: CatalogLink,
  ): Promise<string | null> {
    const [plural, list, filterType] =
      kind === 'studio'
        ? ['Studios', 'studios', 'StudioFilterType']
        : ['Tags', 'tags', 'TagFilterType'];
    const extra = link ? ' name stash_ids { endpoint stash_id }' : '';
    const payload = (await this.executeQuery(
      config,
      `query ByAlias($filter: ${filterType}) { find${plural}(${kind}_filter: $filter, filter: { per_page: 1 }) { ${list} { id${extra} } } }`,
      { filter: { aliases: { value: name, modifier: 'EQUALS' } } },
    ).catch(() => null)) as unknown as {
      data?: Record<
        string,
        Record<string, Array<Record<string, unknown>>> | undefined
      >;
    } | null;
    const row = payload?.data?.[`find${plural}`]?.[list]?.[0];
    if (row && link && linkedElsewhere(row, link)) {
      throw this.linkedElsewhereError(
        kind,
        this.normalizeOptionalString(row.name) ?? name,
      );
    }
    return this.normalizeOptionalString(row?.id);
  }

  /** Stash has one by this name, but it's a different entry on that catalog. */
  protected linkedElsewhereError(kind: string, name: string): Error {
    return new BadGatewayException(
      `Stash's ${kind} ${name} is linked to a different entry on that catalog, so it wasn't used. Merge or relink it in Stash, then match again.`,
    );
  }

  /** From "name 'Mr Anal' is used as alias for 'Mr. Anal'", the 'Mr. Anal'. */
  protected aliasOwner(error: unknown): string | null {
    const message = error instanceof Error ? error.message : String(error);
    return /is used as alias for '([^']+)'/.exec(message)?.[1] ?? null;
  }

  protected async findEntityByName(
    config: StashAdapterBaseConfig,
    kind: 'studio' | 'performer' | 'tag',
    name: string,
    disambiguation?: string | null,
    link?: CatalogLink,
  ): Promise<string | null> {
    const plural =
      kind === 'studio'
        ? 'Studios'
        : kind === 'performer'
          ? 'Performers'
          : 'Tags';
    const list =
      kind === 'studio'
        ? 'studios'
        : kind === 'performer'
          ? 'performers'
          : 'tags';
    const filterType =
      kind === 'studio'
        ? 'StudioFilterType'
        : kind === 'performer'
          ? 'PerformerFilterType'
          : 'TagFilterType';
    const extra =
      (kind === 'performer' ? ' disambiguation' : '') +
      (link && kind !== 'tag' ? ' stash_ids { endpoint stash_id }' : '');
    const payload = (await this.executeQuery(
      config,
      `query ByName($filter: ${filterType}) { find${plural}(${kind}_filter: $filter, filter: { per_page: 10 }) { ${list} { id name${extra} } } }`,
      { filter: { name: { value: name, modifier: 'EQUALS' } } },
    )) as unknown as {
      data?: Record<
        string,
        { [key: string]: Array<Record<string, unknown>> } | undefined
      >;
    };
    const rows = payload.data?.[`find${plural}`]?.[list] ?? [];
    let exact = rows.filter(
      (row) =>
        (this.normalizeOptionalString(row.name) ?? '').toLowerCase() ===
        name.toLowerCase(),
    );
    if (kind === 'performer' && disambiguation) {
      exact = exact.filter(
        (row) =>
          (
            this.normalizeOptionalString(row.disambiguation) ?? ''
          ).toLowerCase() === disambiguation.toLowerCase(),
      );
    }
    // One linked to a different entry on the same catalog is someone else.
    const usable = link
      ? exact.filter((row) => !linkedElsewhere(row, link))
      : exact;
    if (usable.length === 0 && exact.length > 0) {
      throw this.linkedElsewhereError(kind, name);
    }
    return this.normalizeOptionalString(usable[0]?.id);
  }

  protected toOrganizerScene(value: unknown): StashOrganizerScene | null {
    const scene = value as Record<string, unknown> | null | undefined;
    const id = this.normalizeOptionalString(scene?.id);
    if (!scene || !id) {
      return null;
    }
    const num = (input: unknown) =>
      typeof input === 'number' && Number.isFinite(input) ? input : null;
    const studio = scene.studio as Record<string, unknown> | null | undefined;
    const studioId = this.normalizeOptionalString(studio?.id);
    const studioName = this.normalizeOptionalString(studio?.name);
    const paths = scene.paths as Record<string, unknown> | null | undefined;
    return {
      id,
      title: this.normalizeOptionalString(scene.title),
      code: this.normalizeOptionalString(scene.code),
      date: this.normalizeOptionalString(scene.date),
      organized: scene.organized === true,
      createdAt: this.normalizeOptionalString(scene.created_at),
      screenshotVersion: stashImageVersion(paths?.screenshot),
      studio:
        studioId && studioName ? { id: studioId, name: studioName } : null,
      performers: (Array.isArray(scene.performers)
        ? scene.performers
        : []
      ).flatMap((entry) => {
        const name = this.normalizeOptionalString(
          (entry as Record<string, unknown> | null)?.name,
        );
        return name ? [name] : [];
      }),
      performerDetails: (Array.isArray(scene.performers)
        ? scene.performers
        : []
      ).flatMap((entry) => {
        const record = entry as Record<string, unknown> | null;
        const name = this.normalizeOptionalString(record?.name);
        return name
          ? [{ name, gender: this.normalizeOptionalString(record?.gender) }]
          : [];
      }),
      tagIds: (Array.isArray(scene.tags) ? scene.tags : []).flatMap((entry) => {
        const tagId = this.normalizeOptionalString(
          (entry as Record<string, unknown> | null)?.id,
        );
        return tagId ? [tagId] : [];
      }),
      stashIds: (Array.isArray(scene.stash_ids) ? scene.stash_ids : []).flatMap(
        (entry) => {
          const row = entry as Record<string, unknown> | null;
          const endpoint = this.normalizeOptionalString(row?.endpoint);
          const stashId = this.normalizeOptionalString(row?.stash_id);
          return endpoint && stashId ? [{ endpoint, stashId }] : [];
        },
      ),
      files: (Array.isArray(scene.files) ? scene.files : []).flatMap(
        (entry) => {
          const file = entry as Record<string, unknown> | null;
          const fileId = this.normalizeOptionalString(file?.id);
          const path = this.normalizeOptionalString(file?.path);
          if (!file || !fileId || !path) {
            return [];
          }
          return [
            {
              id: fileId,
              path,
              basename:
                this.normalizeOptionalString(file.basename) ??
                path.split(/[\\/]/).pop() ??
                path,
              duration: num(file.duration),
              size:
                num(file.size) ??
                (typeof file.size === 'string'
                  ? Number(file.size) || null
                  : null),
              width: num(file.width),
              height: num(file.height),
              fingerprints: (Array.isArray(file.fingerprints)
                ? file.fingerprints
                : []
              ).flatMap((print) => {
                const row = print as Record<string, unknown> | null;
                const type = this.normalizeOptionalString(row?.type);
                const value = row?.value;
                const fingerprint =
                  typeof value === 'string' || typeof value === 'number'
                    ? String(value).trim()
                    : null;
                return type && fingerprint
                  ? [{ type: type.toLowerCase(), value: fingerprint }]
                  : [];
              }),
            },
          ];
        },
      ),
    };
  }

  // ---------- movie groups ----------

  /**
   * Scenes with a file under this folder that belong to no group yet: the
   * movies still to be put in one. Stash's path filter is a loose match, so
   * the caller still checks each path.
   */
  async findUngroupedScenesIn(
    config: StashAdapterBaseConfig,
    folder: string,
    page: number,
    perPage: number,
  ): Promise<{ total: number; scenes: StashOrganizerScene[] }> {
    const payload = (await this.executeQuery(
      config,
      `query UngroupedIn($filter: FindFilterType, $scene_filter: SceneFilterType) {
        findScenes(filter: $filter, scene_filter: $scene_filter) {
          count
          scenes { ${STASH_ORGANIZER_SCENE_FIELDS} }
        }
      }`,
      {
        filter: {
          page: Math.max(1, Math.floor(page)),
          per_page: Math.min(100, Math.max(1, Math.floor(perPage))),
          sort: 'created_at',
          direction: 'DESC',
        },
        scene_filter: {
          path: { value: folder, modifier: 'INCLUDES' },
          groups: { modifier: 'IS_NULL' },
        },
      },
    )) as unknown as {
      data?: { findScenes?: { count?: unknown; scenes?: unknown[] } };
    };
    const found = payload.data?.findScenes;
    return {
      total: typeof found?.count === 'number' ? found.count : 0,
      scenes: (found?.scenes ?? []).flatMap((scene) => {
        const parsed = this.toOrganizerScene(scene);
        return parsed ? [parsed] : [];
      }),
    };
  }

  /** The group that has this exact address among its links, or null. */
  async findGroupByUrl(
    config: StashAdapterBaseConfig,
    url: string,
  ): Promise<string | null> {
    const perPage = 25;
    // Stash's filter is a loose match (other movies' pages that start the
    // same way come back too), so every page of it is read until the
    // address itself turns up.
    for (let page = 1; ; page++) {
      const payload = (await this.executeQuery(
        config,
        `query GroupByUrl($filter: GroupFilterType, $find: FindFilterType) {
          findGroups(group_filter: $filter, filter: $find) { groups { id urls } }
        }`,
        {
          filter: { url: { value: url, modifier: 'INCLUDES' } },
          find: {
            page,
            per_page: perPage,
            sort: 'created_at',
            direction: 'ASC',
          },
        },
      )) as unknown as {
        data?: { findGroups?: { groups?: Array<Record<string, unknown>> } };
      };
      const rows = payload.data?.findGroups?.groups ?? [];
      const match = rows.find(
        (row) => Array.isArray(row.urls) && row.urls.includes(url),
      );
      if (match) {
        return this.idOf(match.id);
      }
      if (rows.length < perPage) {
        return null;
      }
    }
  }

  /** A studio already in Stash with this name, or null (none is created). */
  async findStudioByName(
    config: StashAdapterBaseConfig,
    name: string,
  ): Promise<string | null> {
    return this.findEntityByName(config, 'studio', name).catch(() => null);
  }

  /** Makes a group (a movie, in Stash); covers are picture addresses Stash downloads. */
  async createGroup(
    config: StashAdapterBaseConfig,
    input: StashGroupInput,
  ): Promise<string> {
    const payload = (await this.executeQuery(
      config,
      `mutation CreateGroup($input: GroupCreateInput!) { groupCreate(input: $input) { id } }`,
      {
        input: {
          name: input.name,
          ...(input.date ? { date: input.date } : {}),
          ...(input.duration ? { duration: Math.round(input.duration) } : {}),
          ...(input.studioId ? { studio_id: input.studioId } : {}),
          ...(input.synopsis ? { synopsis: input.synopsis } : {}),
          ...(input.urls.length ? { urls: input.urls } : {}),
          ...(input.frontImageUrl ? { front_image: input.frontImageUrl } : {}),
          ...(input.backImageUrl ? { back_image: input.backImageUrl } : {}),
        },
      },
    )) as unknown as { data?: { groupCreate?: { id?: unknown } } };
    const id = this.idOf(payload.data?.groupCreate?.id);
    if (!id) {
      throw new BadGatewayException('Stash didn’t make the group.');
    }
    return id;
  }

  /**
   * Puts the scene in the group, keeping any groups it's already in, and
   * fills in the scene's own details from the movie when it has no title
   * yet (so it isn't listed by its file name).
   */
  async addSceneToGroup(
    config: StashAdapterBaseConfig,
    sceneId: string,
    groupId: string,
    details: StashGroupSceneDetails | null,
  ): Promise<void> {
    const id = this.normalizeEntityId(sceneId);
    if (!id) {
      throw new BadGatewayException(`“${sceneId}” isn’t a Stash scene id.`);
    }
    const current = (await this.executeQuery(
      config,
      `query SceneGroups($id: ID!) { findScene(id: $id) { title groups { group { id } scene_index } } }`,
      { id },
    )) as unknown as {
      data?: {
        findScene?: {
          title?: unknown;
          groups?: Array<{ group?: { id?: unknown }; scene_index?: unknown }>;
        } | null;
      };
    };
    const scene = current.data?.findScene;
    if (!scene) {
      throw new BadGatewayException(
        `Stash no longer has scene ${id}, so it wasn’t put in the group.`,
      );
    }
    const groups = (scene.groups ?? []).flatMap((entry) => {
      const groupIdOf = this.idOf(entry.group?.id);
      return groupIdOf
        ? [
            {
              group_id: groupIdOf,
              ...(typeof entry.scene_index === 'number'
                ? { scene_index: entry.scene_index }
                : {}),
            },
          ]
        : [];
    });
    if (groups.some((entry) => entry.group_id === groupId)) {
      return;
    }
    const untitled = !this.normalizeOptionalString(scene.title);
    await this.executeQuery(
      config,
      `mutation AddToGroup($input: SceneUpdateInput!) { sceneUpdate(input: $input) { id } }`,
      {
        input: {
          id,
          groups: [...groups, { group_id: groupId }],
          ...(untitled && details
            ? {
                title: details.title,
                ...(details.date ? { date: details.date } : {}),
                ...(details.studioId ? { studio_id: details.studioId } : {}),
                ...(details.details ? { details: details.details } : {}),
                ...(details.urls.length ? { urls: details.urls } : {}),
                ...(details.coverImageUrl
                  ? { cover_image: details.coverImageUrl }
                  : {}),
              }
            : {}),
        },
      },
    );
  }

  /** A Stash id from a GraphQL answer (a string, or now and then a number). */
  private idOf(value: unknown): string | null {
    return typeof value === 'string' || typeof value === 'number'
      ? this.normalizeEntityId(String(value))
      : null;
  }

  // ---------- tag cleanup ----------
}

/** A StashDB (or other catalog) entry: where it lives and its id there. */
interface CatalogLink {
  endpoint: string;
  stashId: string;
}

/** True when the row already has another id on the link's catalog. */
function linkedElsewhere(
  row: Record<string, unknown>,
  link: CatalogLink,
): boolean {
  const ids = Array.isArray(row.stash_ids) ? row.stash_ids : [];
  return ids.some((entry: unknown) => {
    const value = entry as { endpoint?: unknown; stash_id?: unknown } | null;
    return (
      value?.endpoint === link.endpoint &&
      typeof value.stash_id === 'string' &&
      value.stash_id !== link.stashId
    );
  });
}

/**
 * The links with those under one spelling of an address moved to another,
 * each keeping its id, or null to leave them as they are: when none is under
 * it, or when one would land beside another id already there (which is
 * right can't be told from here).
 */
function relinked(
  value: unknown,
  from: string,
  to: string,
): Array<{ endpoint: string; stash_id: string }> | null {
  const links = (Array.isArray(value) ? value : []).flatMap(
    (entry: unknown) => {
      const link = entry as { endpoint?: unknown; stash_id?: unknown } | null;
      return typeof link?.endpoint === 'string' &&
        typeof link.stash_id === 'string'
        ? [{ endpoint: link.endpoint, stash_id: link.stash_id }]
        : [];
    },
  );
  const moving = links.filter((link) => link.endpoint === from);
  if (moving.length === 0) {
    return null;
  }
  const there = new Set(
    links.filter((link) => link.endpoint === to).map((link) => link.stash_id),
  );
  // Every id moves over, and one already under Stash's spelling is kept
  // once. Left as it is only when each side has an id the other hasn't:
  // which of those is right can't be told from here.
  const movingIds = new Set(moving.map((link) => link.stash_id));
  if (
    moving.some((link) => !there.has(link.stash_id)) &&
    [...there].some((id) => !movingIds.has(id))
  ) {
    return null;
  }
  const out = new Map<string, { endpoint: string; stash_id: string }>();
  for (const link of links) {
    const endpoint = link.endpoint === from ? to : link.endpoint;
    out.set(`${endpoint}\n${link.stash_id}`, {
      endpoint,
      stash_id: link.stash_id,
    });
  }
  return [...out.values()];
}

/** Which catalog an address is: ThePornDB's hosts count as one. */
function catalogService(url: string): string | null {
  try {
    const host = new URL(url.trim()).host.toLowerCase();
    return host === 'theporndb.net' || host.endsWith('.theporndb.net')
      ? 'theporndb.net'
      : host;
  } catch {
    return null;
  }
}

/** The same stash-box address, whatever the case or a trailing slash. */
function sameEndpoint(a: string, b: string): boolean {
  const clean = (value: string) =>
    value.trim().replace(/\/+$/, '').toLowerCase();
  return clean(a) === clean(b);
}
