#!/bin/bash
#SBATCH --job-name=cfd
#SBATCH --account=abc123456
#SBATCH --partition=wholenode
#SBATCH --nodes=2
#SBATCH --ntasks=256
#SBATCH --cpus-per-task=1
#SBATCH --time=1-00:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

module load gcc openmpi

srun ./solver input.dat
