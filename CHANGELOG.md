# Changelog

This file lists the changes in each release. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- The form now starts on Any cluster instead of Borah. Share links keep the cluster they were made with.
- Every drop-down shows a small arrow at its right end, so it reads as a menu.
- The section labels (Cluster, Basics, Resources and the rest) are heavier and a little larger.

## [0.5.0] - 2027-01-01

### Added

- An embed build for other sites. `npm run build` writes `job-script-helper.js` and `job-script-helper.css` to `dist-embed/`, and a host page opens either view in a box on its own page. The README's "Put it on another site" section shows how.
- The embed keeps all its styles inside its box, and a host page can set the app's colour variables to match its theme.
- On a host page, "Edit it in the form" can open the host's Write page with the pasted script's settings.
- A release workflow that attaches the embed files and a `SHA256SUMS` file to each published release.

### Changed

- The project is now called Job Script Helper, and the repository is `job-script-helper`. The old name covered Slurm only, and the page also writes PBS Pro and LSF scripts. Old GitHub links redirect to the new name.
- The page title, header, footer link and the "report an outdated preset" links use the new name.
- The README has a table of every cluster preset and a link to this file.
- The app's markup moved from `index.html` to `src/app.html`, and `src/app.ts` draws it into the page. The standalone page works as before.

## [0.4.0] - 2027-01-01

### Added

- Presets for the NSF ACCESS systems Anvil, Expanse, Delta and Bridges-2.
- A preset for OLCF Frontier, with time limits that grow with job size.
- A preset for ALCF Aurora, the first PBS Pro cluster. It writes whole-node `select` lines, `place=scatter` and the `filesystems` line.
- Presets for Slurm on Google Cloud (Cluster Toolkit) and Azure CycleCloud, with a VM size field on Azure.
- Cloud storage copying from Google Cloud Storage with `gcloud storage` and from Azure Blob Storage with `azcopy`.
- Checks for a missing GPU type on Bridges-2, too few nodes for a queue, time limits that depend on job size, and Azure keys, SAS tokens and client secrets in a script.

### Changed

- The cluster menu follows the scheduler you pick.
- The generic preset is now called "Any cluster".
- The cloud storage section covers S3, Google Cloud Storage and Azure Blob Storage.

### Fixed

- A pasted Frontier script that used the debug QOS was read as a plain batch job, so it missed the 2-hour debug limit.

## [0.3.0] - 2026-12-31

### Added

- Presets for AWS ParallelCluster and AWS Parallel Computing Service (PCS), with an EC2 instance type field for `--constraint`.
- S3 copying: copy inputs in before the command and upload results to a folder for each job ID after it.
- A check for AWS keys written into a script.

### Fixed

- Array tasks could overwrite each other's local results. Each task now writes to its own `"$RESULTS_DIR"`.
- A failed S3 download did not stop the job.
- Unusual characters in S3 paths were not quoted safely.

## [0.2.0] - 2026-12-31

### Added

- **Explain my script**: paste a script to get each line explained and checked, then load it into the form.
- PBS Pro and IBM LSF output from the same form.
- Presets for NERSC Perlmutter and Idaho C3+3's Lemhi, which replaced Falcon.

### Fixed

- Loading a script into the form dropped options such as `--dependency`. They now go in an "Other Slurm options" field.
- `module purge` could move after `module load`. The original order is kept.
- Quoted file names were cut off at the first space.

## [0.1.0] - 2026-12-31

### Added

- The first version: a form, a live Slurm script with an explanation for each line, copy, download as `job.sh`, share links and job arrays.
- A generic preset and a preset for Boise State's Borah.
- Checks for the ten most common mistakes, such as a GPU on a CPU partition or more memory than a node has.

[Unreleased]: https://github.com/Dr-Titus100/job-script-helper/compare/v0.5.0...main
[0.5.0]: https://github.com/Dr-Titus100/job-script-helper/releases/tag/v0.5.0
[0.4.0]: https://github.com/Dr-Titus100/job-script-helper/pull/4
[0.3.0]: https://github.com/Dr-Titus100/job-script-helper/pull/3
[0.2.0]: https://github.com/Dr-Titus100/job-script-helper/pull/2
[0.1.0]: https://github.com/Dr-Titus100/job-script-helper/pull/1
