import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await expect(page.locator('#script .line').first()).toHaveText(/#!\/bin\/bash/);
  expect(errors).toEqual([]);
});

test('starts on Any cluster with a working script', async ({ page }) => {
  const script = page.locator('#script');
  await expect(page.locator('#cluster')).toHaveValue('generic');
  await expect(page.locator('#explain-cluster')).toHaveValue('generic');
  await expect(script).not.toContainText('--partition=');
  await expect(script).toContainText('#SBATCH --time=01:00:00');
  await expect(page.locator('#warnings .w-error')).toHaveCount(0);
});

test('updates the script as the form changes', async ({ page }) => {
  await page.fill('[name=cpusPerTask]', '8');
  await page.fill('[name=hours]', '30');
  await expect(page.locator('#script')).toContainText('--cpus-per-task=8');
  await expect(page.locator('#script')).toContainText('--time=1-06:00:00');
  await expect(page.locator('#script')).toContainText('export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK');
});

test('warns about a GPU on a CPU partition and too much memory', async ({ page }) => {
  await page.selectOption('#cluster', 'borah');
  await page.fill('[name=gpus]', '1');
  await page.fill('[name=memGB]', '500');
  const warnings = page.locator('#warnings');
  await expect(warnings.locator('[data-id="gpu-on-cpu-partition"]')).toBeVisible();
  await expect(warnings.locator('[data-id="mem-over-node"]')).toContainText('bigmem');
});

test('offers GPU types on a mixed GPU partition', async ({ page }) => {
  await page.selectOption('#cluster', 'borah');
  await page.selectOption('#partition-select', 'gpu');
  await page.fill('[name=gpus]', '2');
  await page.selectOption('#gpu-type-select', 'L40');
  await expect(page.locator('#script')).toContainText('--gres=gpu:L40:2');
  await expect(page.locator('#warnings .w-error')).toHaveCount(0);
});

test('explains a line when it is tapped', async ({ page }) => {
  await page.locator('#script .line', { hasText: '--mem=' }).click();
  await expect(page.locator('#explain')).toContainText('Asks for 4 GB of memory on each node');
});

test('generic preset takes a typed partition', async ({ page }) => {
  await page.selectOption('#cluster', 'generic');
  await expect(page.locator('#partition-text')).toBeVisible();
  await page.fill('#partition-text', 'compute');
  await expect(page.locator('#script')).toContainText('--partition=compute');
});

test('job array adds the array line and the example command', async ({ page }) => {
  await page.check('[name=arrayEnabled]');
  await page.fill('[name=arraySpec]', '1-20%5');
  await page.locator('summary', { hasText: 'Example' }).click();
  await page.click('#use-array-example');
  const script = page.locator('#script');
  await expect(script).toContainText('#SBATCH --array=1-20%5');
  await expect(script).toContainText('--output=slurm-%A_%a.out');
  await expect(script).toContainText('sed -n "${SLURM_ARRAY_TASK_ID}p" files.txt');
});

test('comments switch writes explanations into the script', async ({ page }) => {
  await page.selectOption('#cluster', 'borah');
  await page.check('[name=commentLines]');
  await expect(page.locator('#script')).toContainText('# Sends the job to the "bsudfq" partition');
});

test('download gives job.sh with the script', async ({ page }) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  expect(download.suggestedFilename()).toBe('job.sh');
  const path = await download.path();
  const fs = await import('node:fs');
  expect(fs.readFileSync(path, 'utf8')).toMatch(/^#!\/bin\/bash\n#SBATCH --job-name=my-job\n/);
});

test('share link restores the settings', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.selectOption('#cluster', 'borah');
  await page.fill('[name=jobName]', 'shared-run');
  await page.selectOption('#partition-select', 'bigmem');
  await page.click('#share');
  await expect(page).toHaveURL(/#s=/);
  const url = page.url();
  const other = await context.newPage();
  await other.goto(url);
  await expect(other.locator('#script')).toContainText('--job-name=shared-run');
  await expect(other.locator('#script')).toContainText('--partition=bigmem');
  await expect(other.locator('#cluster')).toHaveValue('borah');
});

test('page fits a phone screen', async ({ page }) => {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  const viewport = page.viewportSize()!.width;
  expect(width).toBeLessThanOrEqual(viewport);
});

test('NERSC writes QOS and constraint lines and no partition', async ({ page }) => {
  await page.selectOption('#cluster', 'nersc');
  await page.selectOption('#partition-select', 'gpu-debug');
  await page.fill('[name=gpus]', '1');
  const script = page.locator('#script');
  await expect(script).toContainText('#SBATCH --qos=debug');
  await expect(script).toContainText('#SBATCH --constraint=gpu');
  await expect(script).not.toContainText('--partition');
  await page.fill('[name=hours]', '2');
  await expect(page.locator('#warnings [data-id="time-over-limit"]')).toBeVisible();
});

test('Lemhi preset offers its partitions', async ({ page }) => {
  await page.selectOption('#cluster', 'lemhi');
  await expect(page.locator('#script')).toContainText('--partition=reg');
  await page.selectOption('#partition-select', 'high-memory');
  await expect(page.locator('#partition-info')).toContainText('3 TB');
});

test('PBS and LSF output', async ({ page }) => {
  await page.selectOption('#format', 'pbs');
  await expect(page.locator('#cluster')).toHaveValue('generic');
  await expect(page.locator('#cluster option')).toHaveText([/Plain|Generic|Any/i, /Aurora/]);
  await page.fill('#partition-text', 'workq');
  const script = page.locator('#script');
  await expect(script).toContainText('#PBS -q workq');
  await expect(script).toContainText('#PBS -l walltime=01:00:00');
  await expect(script).toContainText('cd "$PBS_O_WORKDIR"');
  await expect(page.locator('#submit-cmd')).toHaveText('qsub job.sh');

  await page.selectOption('#format', 'lsf');
  await expect(page.locator('#cluster-field')).toBeHidden();
  await expect(script).toContainText('#BSUB -q workq');
  await expect(script).toContainText('#BSUB -W 1:00');
  await expect(page.locator('#submit-cmd')).toHaveText('bsub < job.sh');
  await page.locator('#script .line', { hasText: '#BSUB -n' }).click();
  await expect(page.locator('#explain')).toContainText('slots');

  await page.selectOption('#format', 'slurm');
  await expect(page.locator('#cluster-field')).toBeVisible();
  await expect(script).toContainText('#SBATCH');
});

test('Aurora writes a PBS script with its required lines', async ({ page }) => {
  await page.selectOption('#format', 'pbs');
  await page.selectOption('#cluster', 'aurora');
  const script = page.locator('#script');
  await expect(script).toContainText('#PBS -q debug');
  await expect(script).toContainText('#PBS -l select=1');
  await expect(script).not.toContainText('ncpus=');
  await expect(script).toContainText('#PBS -l place=scatter');
  await expect(script).toContainText('#PBS -l filesystems=home:flare');
  await page.locator('#script .line', { hasText: 'filesystems=' }).click();
  await expect(page.locator('#explain')).toContainText('PBS holds the job');
  await page.selectOption('#partition-select', 'prod');
  await expect(page.locator('#warnings [data-id="nodes-under-min"]')).toBeVisible();

  await page.selectOption('#format', 'slurm');
  await expect(page.locator('#cluster')).not.toHaveValue('aurora');
  await expect(script).toContainText('#SBATCH');
});

test('Frontier limits time by job size', async ({ page }) => {
  await page.selectOption('#cluster', 'frontier');
  await page.fill('[name=account]', 'abc123');
  await page.fill('[name=hours]', '4');
  await expect(page.locator('#warnings [data-id="time-over-size-limit"]')).toBeVisible();
  await page.fill('[name=nodes]', '100');
  await page.fill('[name=ntasks]', '100');
  await expect(page.locator('#warnings [data-id="time-over-size-limit"]')).toHaveCount(0);
});

test('Explain my script finds mistakes and loads into the form', async ({ page }) => {
  await page.click('#tab-explain');
  await expect(page.locator('#view-write')).toBeHidden();
  await page.fill('#paste', '#!/bin/bash\n#SBATCH -J old-run\n#SBATCH --mem=4\n#SBATCH --time=2:00\npython run.py\n#SBATCH --mail-type=END\n');
  const warnings = page.locator('#explain-warnings');
  await expect(warnings.locator('[data-id="late-sbatch-6"]')).toBeVisible();
  await expect(warnings.locator('[data-id="mem-no-unit-mem"]')).toBeVisible();
  await expect(warnings.locator('[data-id="time-mm-ss"]')).toBeVisible();
  await expect(page.locator('#explain-lines')).toContainText('Asks for 4 MB of memory');

  await page.click('#explain-edit');
  await expect(page.locator('#view-write')).toBeVisible();
  await expect(page.locator('[name=jobName]')).toHaveValue('old-run');
  await expect(page.locator('#script')).toContainText('--time=00:02:00');
});

test('the example script explains itself', async ({ page }) => {
  await page.click('#tab-explain');
  await page.click('#explain-example');
  await expect(page.locator('#explain-warnings .w-error')).toHaveCount(1);
  await expect(page.locator('#explain-lines li')).toHaveCount(10);
});

test('loading a script keeps options the form has no field for', async ({ page }) => {
  await page.click('#tab-explain');
  await page.fill('#paste', '#!/bin/bash\n#SBATCH --time=1:00:00\n#SBATCH --dependency=afterok:123\nmodule purge\nmodule load python\npython run.py\n');
  await page.click('#explain-edit');
  await expect(page.locator('[name=extraDirectives]')).toHaveValue('--dependency=afterok:123');
  const script = page.locator('#script');
  await expect(script).toContainText('#SBATCH --dependency=afterok:123');
  await expect(page.locator('[name=command]')).toHaveValue('module purge\nmodule load python\npython run.py');
});

test('AWS ParallelCluster with S3 copying', async ({ page }) => {
  await expect(page.locator('#instance-field')).toBeHidden();
  await page.selectOption('#cluster', 'aws-parallelcluster');
  await expect(page.locator('#instance-field')).toBeVisible();
  await page.fill('#partition-text', 'compute');
  await page.fill('[name=instanceType]', 'c6i.8xlarge');
  const script = page.locator('#script');
  await expect(script).toContainText('#SBATCH --constraint=c6i.8xlarge');

  await expect(page.locator('#s3-details')).toBeHidden();
  await page.check('[name=s3Enabled]');
  await expect(page.locator('#s3-details')).toBeVisible();
  await expect(page.locator('#warnings [data-id="s3-empty"]')).toBeVisible();
  await page.fill('[name=s3Input]', 's3://my-lab-data/inputs/');
  await page.fill('[name=s3Output]', 's3://my-lab-data/results/');
  await page.fill('[name=command]', 'python run.py --out "$RESULTS_DIR"');
  await expect(script).toContainText('aws s3 sync "s3://my-lab-data/inputs/" "inputs/"');
  await expect(script).toContainText('aws s3 sync "$RESULTS_DIR/" "s3://my-lab-data/results/job-$SLURM_JOB_ID/" || status=$?');
  await expect(script).toContainText('exit $status');
  await page.locator('#script .line', { hasText: /^\s*\d*\s*status=/ }).first().click();
  await expect(page.locator('#explain')).toContainText('exit code');

  await page.selectOption('#format', 'lsf');
  await expect(page.locator('#instance-field')).toBeHidden();
  await expect(script).toContainText('job-$LSB_JOBID/');
});

test('Google Cloud and Azure copy with their own tools', async ({ page }) => {
  await page.selectOption('#cluster', 'google-cloud');
  await expect(page.locator('#instance-field')).toBeHidden();
  await page.fill('#partition-text', 'compute');
  await page.check('[name=s3Enabled]');
  await page.fill('[name=s3Input]', 'gs://my-lab-data/reads/');
  await page.fill('[name=s3Output]', 'gs://my-lab-data/aligned/');
  const script = page.locator('#script');
  await expect(script).toContainText('gcloud storage rsync --recursive "gs://my-lab-data/reads/" "reads/"');
  await expect(page.locator('#warnings [data-id="s3-credentials"]')).toContainText('service account');

  await page.selectOption('#cluster', 'azure-cyclecloud');
  await expect(page.locator('#instance-field')).toBeVisible();
  await expect(page.locator('#instance-label')).toHaveText('VM size');
  await page.fill('#partition-text', 'dynamic');
  await page.fill('[name=instanceType]', 'Standard_F4s_v2');
  await page.fill('[name=s3Input]', 'https://mylab.blob.core.windows.net/data/in/');
  await page.fill('[name=s3Output]', 'https://mylab.blob.core.windows.net/data/out/');
  await expect(script).toContainText('#SBATCH --constraint=Standard_F4s_v2');
  await expect(script).toContainText('export AZCOPY_AUTO_LOGIN_TYPE=MSI');
  await expect(script).toContainText('azcopy copy "$RESULTS_DIR/*"');
  await page.locator('#script .line', { hasText: 'AZCOPY_AUTO_LOGIN_TYPE' }).click();
  await expect(page.locator('#explain')).toContainText('managed identity');
});

test('drop-downs show an arrow and section labels are bold', async ({ page }) => {
  const select = await page.locator('#cluster').evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(select).toContain('linear-gradient');
  const weight = await page.locator('legend').first().evaluate((el) => Number(getComputedStyle(el).fontWeight));
  expect(weight).toBeGreaterThanOrEqual(700);
});
