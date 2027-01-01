# Adding a cluster preset

A preset tells the page which partitions a cluster has and what their limits are, so it can warn before a job is submitted. Each preset is one JSON file in `src/presets/`.

## Steps

1. Copy `src/presets/borah.json` (or `nersc.json` for a cluster that uses QOS) to `src/presets/<your-cluster>.json`.
2. Fill in the fields below from your cluster's public docs, then check them with `sinfo -o "%P %c %m %G %l"`.
3. Add the file to the `PRESETS` list in `src/lib/presets.ts`.
4. Add the cluster to the table in `README.md` and a line under Unreleased in `CHANGELOG.md`.
5. Run `npm test` and `npm run build`, then open a pull request.

## Fields

| Field | Meaning |
|---|---|
| `id` | Short name used in share links, such as `borah` |
| `name` | Name shown in the menu |
| `checked` | Date you checked the values, as YYYY-MM-DD |
| `sources` | Links to the pages the values come from |
| `reportUrl` | Optional link where people report an outdated preset |
| `defaultPartition` | Partition picked first |
| `defaultTime` | Time limit the cluster applies when a script gives none |
| `accountRequired` | `true` if every job must name an account |
| `moduleHints` | Modules shown as quick picks |
| `notes` | One or two sentences shown under the preset |
| `aws` | Optional. `parallelcluster` or `pcs` for clusters on AWS, which turns on the instance type field and AWS notes |
| `cloud` | Optional. `gcp` or `azure` for Slurm clusters on Google Cloud or Azure. `azure` turns on the VM size field |
| `gpuFlag` | Optional. `gpus-per-node` to ask for GPUs with `--gpus-per-node`. The default writes `--gres=gpu:N` |
| `mpiLoaded` | Optional. `true` when an MPI library is loaded by default, so the page does not ask for an MPI module |
| `scheduler` | Optional. `pbs` for a PBS Pro cluster. The preset then shows up when PBS Pro is picked |
| `pbs` | Optional PBS settings: `wholeNodes` (`true` when jobs always get whole nodes) and `filesystems` (the value for `-l filesystems=`) |
| `partitions` | One entry per partition, described below |

Each partition has:

| Field | Meaning |
|---|---|
| `name` | Partition name exactly as Slurm knows it. On clusters that use a QOS in place of partitions, a short id such as `cpu-regular` |
| `label` | Optional text for the menu, such as `CPU nodes, regular` |
| `partition` | Optional Slurm partition to request when it differs from `name`. Set `null` to write no partition line |
| `qos` | Optional QOS to write as `--qos` |
| `constraint` | Optional node feature to write as `--constraint` |
| `minTime` | Optional shortest time limit the queue accepts, as `D-HH:MM:SS` |
| `minNodes` | Optional. Fewest nodes a job here may ask for |
| `nodeTimeLimits` | Optional. Time limits that grow with job size, smallest first, as `[{ "maxNodes": 91, "maxTime": "02:00:00" }]` |
| `threadsPerCore` | Optional. Set to 2 when Slurm counts each hardware thread as a CPU |
| `kind` | `cpu` or `gpu` |
| `coresPerNode` | CPUs Slurm can give on the largest node (threads, when `threadsPerCore` is 2), or `null` if unknown |
| `memPerNodeGB` | Memory in GB on the largest node, or `null` if unknown |
| `gpusPerNode` | GPUs on the node with the most, `0` for CPU partitions |
| `gpuTypes` | GPU type names for `--gres=gpu:TYPE:N` when the partition mixes types, otherwise `[]` |
| `gpuTypeRequired` | Optional. `true` when jobs must name a GPU type, as on Bridges-2 |
| `maxNodesPerUser` | Most nodes one user may hold, or `null` for no limit |
| `maxTime` | Longest time limit, as `D-HH:MM:SS` |
| `preemptable` | `true` if jobs here can be stopped and requeued |
| `mixedNodes` | `true` if the nodes differ from each other |
| `notes` | One sentence about the partition |

When nodes in a partition differ, give the largest values. The checks then flag only requests that no node could meet. Use `null` when you are not sure, so the page skips that check instead of giving a wrong warning.

## Writing style

Notes, explanations and warnings use short, plain sentences, with no em dashes and no semicolons. `npm run check:copy` and the unit tests check this.
