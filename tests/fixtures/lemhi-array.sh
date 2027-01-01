#!/bin/bash
#SBATCH --job-name=sweep
#SBATCH --partition=tiny
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=8G
#SBATCH --time=02:00:00
#SBATCH --array=1-50%10
#SBATCH --output=sweep-%A_%a.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"
echo "Array task $SLURM_ARRAY_TASK_ID"

eval "$(conda shell.bash hook)"
conda activate analysis

python sweep.py --task "$SLURM_ARRAY_TASK_ID"
