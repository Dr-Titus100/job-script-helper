#!/bin/bash
#SBATCH --job-name=sweep
#SBATCH --account=lab-123
#SBATCH --partition=compute
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem-per-cpu=1536M
#SBATCH --time=00:30:00
#SBATCH --array=1-100%10
#SBATCH --output=slurm-%A_%a.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"
echo "Array task $SLURM_ARRAY_TASK_ID"

module load R/4.4.1

Rscript run.R "$SLURM_ARRAY_TASK_ID"
