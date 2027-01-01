#!/bin/bash
#SBATCH --job-name=stats
#SBATCH --account=abc123
#SBATCH --partition=shared
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=16
#SBATCH --mem=32G
#SBATCH --time=06:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

module load cpu slurm
export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

Rscript analysis.R
