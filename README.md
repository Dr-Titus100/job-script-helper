# Job Script Helper

Batch scripts for Slurm, PBS Pro and LSF, explained line by line.

A web page that writes a correct batch script from plain choices: how many CPUs or GPUs, how much memory, how long, which software and where the output goes. It writes Slurm scripts, and the same job as PBS Pro or LSF. Every line comes with a short explanation, and the page warns about common mistakes before you submit. It can also read a script you already have, explain each line and check it.

It runs fully in the browser. Nothing you type is sent anywhere, and nothing is stored.

## What it does

- A form grouped into Cluster, Basics, Resources, Software, Output and email, Cloud storage and Job array.
- A live script preview with colour. Hover over a line, or tap it, to see what it does.
- An option to write the explanations into the script as comments.
- Copy, download as `job.sh`, and a share link that keeps the settings in the URL.
- PBS Pro and IBM LSF output from the same form, with Slurm variables in the command swapped for the matching ones. The cluster menu follows the scheduler you pick, so Aurora shows up under PBS Pro.
- **Explain my script**: paste a Slurm script to get every line explained, the same checks as the form, and checks only a hand-written script needs. It catches #SBATCH lines after the first command, `# SBATCH` typos, `--mem=4` with no unit, `--time=2:00` meant as 2 hours, two memory options at once, options set twice, Windows line breaks and a missing shebang. One button loads the script into the form.
- Cloud storage copying for any cluster: copy a file or folder in before the command, then upload a results folder to its own job-ID folder after it. The address picks the tool, so `s3://` uses the AWS CLI, `gs://` uses `gcloud storage` and an Azure blob address uses `azcopy` with the VM's managed identity. The job still ends with the command's exit code, so a failed run shows as failed. For a job array, each task writes to its own `"$RESULTS_DIR"`. The page flags AWS keys, Azure account keys, SAS tokens and client secrets written into a script.

## Clusters

| Preset | Scheduler | What the page knows |
|---|---|---|
| Any cluster | Slurm, PBS Pro, LSF | No limits, so only the general checks run |
| Borah (Boise State) | Slurm | Partitions, node sizes and GPU types |
| Lemhi (Idaho C3+3) | Slurm | Partitions and node sizes. Lemhi replaced Falcon in December 2025 |
| Perlmutter (NERSC) | Slurm | QOS and constraint lines in place of a partition |
| Anvil (Purdue, ACCESS) | Slurm | Partitions, node sizes and the account every job needs |
| Expanse (SDSC, ACCESS) | Slurm | Shared, whole-node, GPU and preempt partitions |
| Delta (NCSA, ACCESS) | Slurm | GPU partitions by type, asked for with `--gpus-per-node` |
| Bridges-2 (PSC, ACCESS) | Slurm | GPU jobs must name a GPU type, and the page stops you if one is missing |
| Frontier (OLCF) | Slurm | AMD GPUs, and time limits that grow with job size: 2 hours up to 91 nodes, 6 hours up to 183 and 12 hours above that |
| Aurora (ALCF) | PBS Pro | Whole-node `select` lines, `place=scatter`, the `filesystems` line, and no jobs under 256 nodes in `prod` |
| AWS ParallelCluster | Slurm | An EC2 instance type field for `--constraint`, nodes that start on demand, and memory limits the admin has to turn on |
| AWS PCS | Slurm | The same instance type field, and what PCS needs for node features |
| Google Cloud (Cluster Toolkit) | Slurm | Notes on nodes that start on demand, with `gs://` storage copying |
| Azure CycleCloud | Slurm | A VM size field for `--constraint` in dynamic partitions |

Cloud presets have no fixed partitions, because every cluster names its own queues. They check less than the university presets.

## Checks for common mistakes

The page catches the mistakes that cost new users a day in the queue:

1. a GPU asked for on a CPU partition
2. more memory than a node has, or so close to it that the job never starts
3. a partition name that does not exist
4. a time limit above the partition limit, or a zero time limit
5. tasks mixed up with CPUs per task
6. more cores than a node has
7. Python, R or MPI used without loading a module or conda environment
8. a log folder that does not exist, which makes the job fail with no log
9. array tasks that all write to one log file
10. more nodes or GPUs than the partition allows

It also catches smaller things, such as an email address with no events picked, and notes when a partition can stop and requeue jobs.

## Run it

You need Node 22 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

## Checks

```bash
npm run build      # type check, then build into dist/
npm run check:copy # house style check on the built page and the presets
npm test           # unit tests for the generator and the checks
npx playwright test  # browser tests on desktop and phone sizes
```

The unit tests compare generated scripts with the reference scripts in `tests/fixtures/`, character for character.

## Host it

`npm run build` writes a static site to `dist/` with relative paths, so the folder works from any web host or from a subfolder of another site. GitHub Pages can serve it for free from this public repository. It needs a workflow that runs `npm run build` and publishes `dist/`, and Pages set to deploy from GitHub Actions under Settings, Pages.

## Put it on another site

`npm run build` also writes an embed build to `dist-embed/`: `job-script-helper.js` and `job-script-helper.css`. Another site loads both and puts one empty box on its page:

```html
<link rel="stylesheet" href="job-script-helper.css" />
<div data-job-script-helper data-view="write"></div>
<script type="module" src="job-script-helper.js"></script>
```

- `data-view` opens `write` (the form) or `explain` (Explain my script). The app's own tabs stay hidden, so the host page can give each view its own page.
- `data-write-url` is optional. On an Explain page, it is where "Edit it in the form" goes, with the pasted script's settings in the address.
- Every style sits inside `@scope (.jsh)`, so the app can't change the rest of the host page. To match the host's colours, set the app's colour variables (`--ink`, `--paper`, `--card`, `--line`, `--focus` and the others at the top of `src/style.css`) on a `.jsh` rule in the host's stylesheet.

Publishing a release on GitHub runs `.github/workflows/release.yml`, which checks the build and attaches the two files with a `SHA256SUMS` file, so a host site can pin a release by tag and checksum.

## Add your cluster

Each cluster is one JSON file in `src/presets/`. See [CONTRIBUTING.md](CONTRIBUTING.md) for the format and the steps. If a preset is out of date, the page links to a new issue for it, or you can [open one here](https://github.com/Dr-Titus100/job-script-helper/issues/new).

## Changes

See [CHANGELOG.md](CHANGELOG.md) for what changed in each release.

## Still to verify

The Borah preset comes from the Boise State Research Computing docs, checked on 2026-12-31:
[scheduling](https://hpc.boisestate.edu/en/latest/scheduling/) and [hardware](https://hpc.boisestate.edu/en/latest/hpc_resources/).

- [ ] Run `sinfo -o "%P %c %m %G %l"` on Borah and compare it with `src/presets/borah.json`.
- [ ] Confirm the GPU type names for `--gres`. The docs show `L40`. The names `V100`, `A30`, `P100` and `RTX8000` are a guess until checked with `sinfo -o "%G"`.
- [ ] Fill in memory for the A30 and RTX8000 nodes, which the docs do not list.
- [ ] Submit one small generated script on Borah to confirm it runs.
- [ ] Lemhi: the docs give no GPU type names for `--gres`, so the preset asks for any GPU. Check `sinfo -o "%P %G"` and confirm whether an account is needed.
- [ ] NERSC: submit one small script on Perlmutter. The page uses `--gres=gpu:N`, and NERSC's own examples often use `--gpus-per-node`, so confirm both work.
- [ ] AWS: submit one ParallelCluster script and one PCS script with S3 copying on. Queue names and instance types differ for every cluster, so the AWS presets check less than the university ones.
- [ ] ACCESS: the Anvil, Expanse, Delta and Bridges-2 presets come from their user guides, checked on 2027-01-01. Compare each with `sinfo -o "%P %c %m %G %l"`, and submit one small script on each. Anvil's `ai` partition has no memory figure in the docs. Bridges-2 uses `--gres=gpu:TYPE:N`, while PSC's batch examples use `--gpus=TYPE:N`, so confirm the first works in batch.
- [ ] Frontier: submit one small script. The page asks for GPUs with `--gpus-per-node`, which OLCF's guide lists, though whole nodes come with all 8 GPUs anyway.
- [ ] Aurora: submit one small script in `debug`. Confirm `filesystems=home:flare` suits your project, and add `daos_user_fs` if you use DAOS.
- [ ] Google Cloud and Azure: submit one script on each with cloud storage copying on. Check that `gcloud` and `azcopy` are on the compute nodes, and that the node identity can read and write the buckets.
- [ ] PBS Pro and LSF scripts follow the vendor docs but have not run on a real PBS or LSF cluster. Sites differ, above all in how LSF counts memory (per slot or per job).

## License

MIT. See [LICENSE](LICENSE).
