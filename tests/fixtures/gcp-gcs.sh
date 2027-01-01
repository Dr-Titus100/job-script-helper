#!/bin/bash
#SBATCH --job-name=align
#SBATCH --partition=compute
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=30
#SBATCH --mem=100G
#SBATCH --time=03:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

mkdir -p "reads"
gcloud storage rsync --recursive "gs://my-lab-data/reads/" "reads/" || { echo "Could not copy the input from Cloud Storage" >&2; exit 1; }
export RESULTS_DIR="results"
mkdir -p "$RESULTS_DIR"

python align.py reads/ "$RESULTS_DIR"

status=$?
gcloud storage rsync --recursive "$RESULTS_DIR/" "gs://my-lab-data/aligned/job-$SLURM_JOB_ID/" || status=$?
exit $status
