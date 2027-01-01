#!/bin/bash
#SBATCH --job-name=render
#SBATCH --partition=dynamic
#SBATCH --constraint=Standard_F4s_v2
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=4
#SBATCH --mem=7G
#SBATCH --time=02:00:00
#SBATCH --array=1-20
#SBATCH --output=logs/%x-%A_%a.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"
echo "Array task $SLURM_ARRAY_TASK_ID"

export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

export AZCOPY_AUTO_LOGIN_TYPE=MSI
azcopy copy "https://mylab.blob.core.windows.net/scenes/frame.blend" . || { echo "Could not copy the input from Azure" >&2; exit 1; }
export RESULTS_DIR="results/task-$SLURM_ARRAY_TASK_ID"
mkdir -p "$RESULTS_DIR"

python render.py frame.blend "$SLURM_ARRAY_TASK_ID" "$RESULTS_DIR"

status=$?
azcopy copy "$RESULTS_DIR/*" "https://mylab.blob.core.windows.net/renders/job-$SLURM_ARRAY_JOB_ID/task-$SLURM_ARRAY_TASK_ID/" --recursive || status=$?
exit $status
