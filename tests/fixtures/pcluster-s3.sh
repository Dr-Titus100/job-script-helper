#!/bin/bash
#SBATCH --job-name=simulate
#SBATCH --partition=compute
#SBATCH --constraint=c6i.8xlarge
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=16
#SBATCH --mem=48G
#SBATCH --time=04:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

aws s3 sync "s3://my-lab-data/inputs/" "inputs/" || { echo "Could not copy the input from S3" >&2; exit 1; }
export RESULTS_DIR="results"
mkdir -p "$RESULTS_DIR"

python simulate.py --in inputs/ --out "$RESULTS_DIR"

status=$?
aws s3 sync "$RESULTS_DIR/" "s3://my-lab-data/results/job-$SLURM_JOB_ID/" || status=$?
exit $status
