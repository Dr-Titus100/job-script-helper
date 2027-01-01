#!/bin/bash
#SBATCH --job-name=infer
#SBATCH --partition=GPU-shared
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=10
#SBATCH --gres=gpu:v100-32:2
#SBATCH --time=04:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

python infer.py
