# Slurm script helper

A web page that writes a correct batch script from plain choices: how many CPUs or GPUs, how much memory, how long, which software and where the output goes. It writes Slurm scripts, and the same job as PBS Pro or LSF. Every line comes with a short explanation, and the page warns about common mistakes before you submit. It can also read a script you already have, explain each line and check it.

It runs fully in the browser. Nothing you type is sent anywhere, and nothing is stored.

## What it does

- A form grouped into Cluster, Basics, Resources, Software, Output and email, and Job array.
- A live script preview with colour. Hover over a line, or tap it, to see what it does.
- An option to write the explanations into the script as comments.
- Copy, download as `job.sh`, and a share link that keeps the settings in the URL.
- Presets for any Slurm cluster, Boise State's Borah, Idaho C3+3's Lemhi (which replaced Falcon in December 2025) and NERSC Perlmutter. On Perlmutter the page writes QOS and constraint lines in place of a partition.
- Presets for AWS ParallelCluster and AWS Parallel Computing Service (PCS). Both run Slurm, so the scripts stay the same. An instance type field writes `--constraint` to pick the EC2 machine, and the explanations cover nodes that start on demand, memory limits on ParallelCluster and what PCS needs for features.
- S3 copying for any cluster: copy a file or folder in from S3 before the command, then upload a results folder to its own job-ID folder after it. The job still ends with the command's exit code, so a failed run shows as failed. The page flags AWS keys written into a script.
- PBS Pro and IBM LSF output from the same form, with Slurm variables in the command swapped for the matching ones.
- **Explain my script**: paste a Slurm script to get every line explained, the same checks as the form, and checks only a hand-written script needs. It catches #SBATCH lines after the first command, `# SBATCH` typos, `--mem=4` with no unit, `--time=2:00` meant as 2 hours, two memory options at once, options set twice, Windows line breaks and a missing shebang. One button loads the script into the form.
- Checks for the mistakes that cost new users a day in the queue:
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

`npm run build` writes a static site to `dist/` with relative paths, so the folder works from any web host or from a subfolder of another site. Once the repository is public, GitHub Pages can serve it for free.

## Add your cluster

Each cluster is one JSON file in `src/presets/`. See [CONTRIBUTING.md](CONTRIBUTING.md) for the format and the steps.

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
- [ ] PBS Pro and LSF scripts follow the vendor docs but have not run on a real PBS or LSF cluster. Sites differ, above all in how LSF counts memory (per slot or per job).

## License

MIT. See [LICENSE](LICENSE).
